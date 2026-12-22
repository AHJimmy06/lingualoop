const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs/promises');
const { Client, Pool } = require('pg');
const { createLinguaLoopQueryExecutor } = require('../../dist/db/postgres.js');
const { runLinguaLoopMigrations } = require('../../dist/db/migrate.js');
const { ModuleStore } = require('../../dist/modules/module-store.js');
const { ModuleRevisionStore } = require('../../dist/modules/module-revision-store.js');
const { LanguagePracticeSessionStore } = require('../../dist/language-practice/language-practice-session-store.js');
const { PracticeCatalogueStore } = require('../../dist/language-practice/practice-catalogue.js');

const IMAGE = 'postgres:16-alpine';
const docker = args => spawnSync('docker', args, { encoding: 'utf8', timeout: 30_000 });
function dockerOutput(args) {
  const result = docker(args);
  assert.equal(result.status, 0, `Disposable PostgreSQL Docker operation failed: ${args[0]}`);
  return result.stdout.trim();
}
async function connectWhenReady(config) {
  for (let i = 0; i < 60; i += 1) {
    const client = new Client(config);
    try { await client.connect(); return client; }
    catch { await client.end().catch(() => {}); await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  throw new Error('Disposable PostgreSQL did not become ready.');
}
function value(result) { assert.equal(result.status, 'ok'); return result.value; }

test('module revisions copy, reuse, remove safely, republish and preserve predecessor history', { timeout: 180_000 }, async t => {
  if (docker(['image', 'inspect', IMAGE, '--format', '{{.Id}}']).status !== 0) {
    t.skip('Local disposable postgres:16-alpine image or Docker is unavailable.');
    return;
  }
  const password = randomUUID().replace(/-/g, '').repeat(2);
  const container = dockerOutput(['run', '--pull=never', '--rm', '--detach', '--publish', '127.0.0.1::5432',
    '--env', `POSTGRES_PASSWORD=${password}`, '--env', 'POSTGRES_DB=lingualoop_module_revisions_test', IMAGE]);
  t.after(() => { dockerOutput(['stop', container]); });
  const port = Number(dockerOutput(['port', container, '5432/tcp']).split(':').at(-1));
  const config = { host: '127.0.0.1', port, database: 'lingualoop_module_revisions_test', user: 'postgres', password, connectionTimeoutMillis: 1_000 };
  const client = await connectWhenReady(config);
  assert.equal(await runLinguaLoopMigrations(client, path.resolve(__dirname, '../../db/migrations')), 22);
  const pool = new Pool(config);
  t.after(() => pool.end());
  const executor = createLinguaLoopQueryExecutor(config, pool);
  const modules = new ModuleStore(executor);
  const revisions = new ModuleRevisionStore(executor);
  const owner = randomUUID();
  const other = randomUUID();
  const student = randomUUID();
  for (const [id, role] of [[owner, 'teacher'], [other, 'teacher'], [student, 'student']]) {
    await pool.query(`INSERT INTO lingualoop_accounts (id, issuer, subject, email, role)
      VALUES ($1::uuid, 'local', $1::uuid::text, $2, $3)`, [id, `${id}@example.test`, role]);
  }
  const input = { title: 'Revision test', sections: [{ id: '1', title: 'Animals', activities: [
    { type: 'fill-blank', prompt: 'Complete.', imageConcept: 'A cat', sentence: 'I see a ___.', acceptedAnswers: ['cat'] },
    { type: 'read-choose', prompt: 'Choose.', imageConcept: 'A dog', passage: 'A dog runs.', options: ['dog', 'cat'], correctIndex: 0 },
  ] }] };
  const imageBytes = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const original = value(await modules.saveDraft(owner, input, input.sections[0].activities.map((_, activityIndex) => ({
    sectionId: '1', activityIndex, target: 'activity', mime: 'image/jpeg', bytes: imageBytes,
  }))));
  value(await modules.publish(owner, original.id));
  const originalActivities = original.sections[0].activities;
  const attempt = value(await modules.appendAttempt(student, original.id, originalActivities[0].id, 0.75));
  const copied = value(await revisions.createDraft(owner, original.id));
  assert.notEqual(copied.id, original.id);
  assert.deepEqual(value(await revisions.createDraft(owner, original.id)), copied, 'duplicate clone requests reuse the existing draft');
  assert.deepEqual(await revisions.createDraft(other, original.id), { status: 'not-found' });
  const copiedRows = await pool.query(`SELECT a.id, a.payload, v.bytes FROM lingualoop_module_activities a
    JOIN lingualoop_module_visuals v ON v.activity_id = a.id AND v.target = 'activity'
    WHERE a.module_id = $1 ORDER BY a.position`, [copied.id]);
  assert.equal(copiedRows.rows.length, 2);
  assert.ok(copiedRows.rows.every(row => !originalActivities.some(activity => activity.id === row.id)));
  assert.deepEqual(copiedRows.rows.map(row => row.payload), originalActivities.map(({ id, ...activity }) => {
    const { type, ...payload } = activity;
    return payload;
  }));
  assert.ok(copiedRows.rows.every(row => Buffer.from(row.bytes).equals(imageBytes)));

  const safeToRemoveId = copiedRows.rows[1].id;
  assert.deepEqual(await revisions.removeDraftActivity(other, copied.id, safeToRemoveId), { status: 'not-found' });
  value(await revisions.removeDraftActivity(owner, copied.id, safeToRemoveId));
  assert.deepEqual(await revisions.removeDraftActivity(owner, copied.id, originalActivities[0].id), { status: 'not-found' });

  // A new attempt on a draft is rejected. Exercise the real FK guard by adding a row only
  // in this isolated disposable DB; removal must roll back the preceding visual deletion.
  await pool.query(`INSERT INTO lingualoop_module_attempts (student_id, activity_id, score) VALUES ($1, $2, 0.5)`, [student, copiedRows.rows[0].id]);
  assert.deepEqual(await revisions.removeDraftActivity(owner, copied.id, copiedRows.rows[0].id), { status: 'unavailable' });
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM lingualoop_module_visuals WHERE activity_id = $1', [copiedRows.rows[0].id])).rows[0].n, 1,
    'foreign-key failure rolls back visual deletion');
  const oldPayload = (await pool.query('SELECT payload FROM lingualoop_module_activities WHERE id = $1', [originalActivities[0].id])).rows[0].payload;
  assert.deepEqual(oldPayload, { prompt: input.sections[0].activities[0].prompt,
    imageConcept: input.sections[0].activities[0].imageConcept, sentence: input.sections[0].activities[0].sentence,
    acceptedAnswers: input.sections[0].activities[0].acceptedAnswers });
  assert.deepEqual(value(await modules.listOwnAttempts(student, original.id)), [attempt]);

  const publishedRevision = value(await revisions.publish(owner, copied.id));
  assert.equal(publishedRevision.predecessorId, original.id);
  assert.deepEqual(await revisions.publish(owner, copied.id), { status: 'not-found' });
  assert.deepEqual(await revisions.removeDraftActivity(owner, copied.id, copiedRows.rows[0].id), { status: 'not-found' });
  assert.equal((await pool.query('SELECT state FROM lingualoop_modules WHERE id = $1', [original.id])).rows[0].state, 'published');
  assert.equal((await pool.query('SELECT state FROM lingualoop_modules WHERE id = $1', [copied.id])).rows[0].state, 'published');
  assert.deepEqual(value(await modules.listOwnAttempts(student, original.id)), [attempt]);

  const next = value(await revisions.createDraft(owner, copied.id));
  assert.notEqual(next.id, copied.id);
  value(await revisions.publish(owner, next.id));
  assert.equal((await pool.query('SELECT revision_of FROM lingualoop_modules WHERE id = $1', [next.id])).rows[0].revision_of, copied.id);

  await t.test('objective-only drafts reuse the conversation engine only after publication', async () => {
    const speaking = { mode: 'speaking', prompt: 'Ask about visiting Rome.', vocabulary: [{ word: 'visit', definition: 'Go to see a place.' }] };
    const writing = { mode: 'writing', prompt: 'Describe farm animals.', requirements: ['Use complete sentences.', 'Order ideas.', 'Use farm vocabulary.'] };
    const settings = { englishLevel: 'A2', difficulty: 'easy' };
    const draft = value(await modules.saveDraft(owner, { title: 'Section goals', sections: [
      { id: '5.1', title: 'Travel', activities: [], objectivePractice: { practice: speaking, settings } },
      { id: '5.2', title: 'Farm', activities: [], objectivePractice: { practice: writing, settings } },
    ] }, []));
    const catalogue = new PracticeCatalogueStore(executor);
    const sessions = new LanguagePracticeSessionStore(executor);
    const privateDetails = value(await modules.getOwned(owner, draft.id));
    const linked = privateDetails.sections[0].practiceId;
    assert.match(linked, /^[a-f0-9-]{36}$/);
    assert.equal(privateDetails.sections[1].practiceId, undefined);
    assert.deepEqual(await catalogue.list(student, 'student'), []);
    assert.equal(await catalogue.detail(student, 'student', linked), null);
    assert.equal(await sessions.createCustomSession(student, linked), null);
    assert.deepEqual(await modules.getPublishedForService(draft.id), { status: 'not-found' });
    value(await modules.publish(owner, draft.id));
    assert.deepEqual(await catalogue.list(student, 'student'), []);
    const published = value(await modules.getPublishedForService(draft.id));
    assert.deepEqual(published.sections.map(s => s.objectivePractice.practice), [speaking, writing]);
    assert.equal((await catalogue.detail(student, 'student', linked)).id, linked);
    const session = await sessions.createCustomSession(student, linked);
    assert.equal(session.level, 'A2');
    assert.deepEqual(session.parameters.map(p => p.requirement), ['Ask about visiting Rome.', 'visit: Go to see a place.']);
    assert.doesNotMatch(JSON.stringify(session), /farm/i);

    const revision = value(await revisions.createDraft(owner, draft.id));
    const revisionSection = value(await modules.getOwned(owner, revision.id)).sections[0];
    assert.notEqual(revisionSection.practiceId, linked);
    assert.deepEqual(revisionSection.objectivePractice, { practice: speaking, settings });
    assert.equal(await sessions.createCustomSession(student, revisionSection.practiceId), null);
    value(await modules.publish(owner, revision.id));
    assert.ok(await sessions.createCustomSession(student, revisionSection.practiceId));
  });

  await t.test('Look and write retirement deletes unused activities but preserves attempted ones as history', async () => {
    const legacy = { type: 'look-write', prompt: 'Name the animal.', imageConcept: 'A cat', acceptedAnswers: ['cat'] };
    const original = value(await modules.saveDraft(owner, { title: 'Legacy writing', sections: [
      { id: '6.1', title: 'Animals', activities: [legacy, legacy] },
    ] }));
    value(await modules.publish(owner, original.id));
    const [used, unused] = original.sections[0].activities;
    const writtenAttempt = value(await modules.appendAttempt(student, original.id, used.id, 1));
    await pool.query(`INSERT INTO lingualoop_module_visuals (activity_id, target, mime, bytes)
      VALUES ($1, 'activity', 'image/jpeg', $2)`, [unused.id, imageBytes]);
    const sql = await fs.readFile(path.resolve(__dirname, '../../db/migrations/022_retire_module_look_write.sql'), 'utf8');
    await pool.query(sql);
    const active = await pool.query('SELECT id, type FROM lingualoop_module_activities WHERE id IN ($1, $2)', [used.id, unused.id]);
    assert.deepEqual(active.rows, [{ id: used.id, type: 'retired-look-write' }]);
    assert.deepEqual(value(await modules.listOwnAttempts(student, original.id)), [writtenAttempt]);
    assert.deepEqual(value(await modules.getOwned(owner, original.id)).sections[0].activities, []);
    assert.deepEqual(value(await modules.getPublishedForService(original.id)).sections[0].activities, []);
    assert.deepEqual(await modules.getOwnedVisual(owner, original.id, used.id, 'activity'), { status: 'not-found' });
    const copiedLegacy = value(await revisions.createDraft(owner, original.id));
    assert.deepEqual(value(await modules.getOwned(owner, copiedLegacy.id)).sections[0].activities, []);
  });
});
