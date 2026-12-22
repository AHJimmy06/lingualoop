const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { Client, Pool } = require('pg');
const { createLinguaLoopQueryExecutor } = require('../../dist/db/postgres.js');
const { runLinguaLoopMigrations } = require('../../dist/db/migrate.js');
const { ModuleStore } = require('../../dist/modules/module-store.js');
const { ModuleService } = require('../../dist/modules/module-service.js');
const { docx, word, paragraph } = require('./fixtures/module-docx.cjs');
const sharp = require('sharp');

const IMAGE = 'postgres:16-alpine';
const docker = (args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 30_000 });
function dockerOutput(args) {
  const result = docker(args);
  assert.equal(result.status, 0, `Disposable PostgreSQL Docker operation failed: ${args[0]}`);
  return result.stdout.trim();
}

async function connectWhenReady(config) {
  for (let i = 0; i < 60; i += 1) {
    const client = new Client(config);
    try {
      await client.connect();
      return client;
    } catch {
      await client.end().catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  throw new Error('Disposable PostgreSQL did not become ready.');
}

const unavailable = { status: 'unavailable' };
const notFound = { status: 'not-found' };
const ok = value => ({ status: 'ok', value });
function value(result) {
  assert.equal(result.status, 'ok');
  return result.value;
}

test('module store persists and isolates real PostgreSQL drafts, publication and append-only progress', {
  timeout: 180_000,
}, async (t) => {
  if (docker(['image', 'inspect', IMAGE, '--format', '{{.Id}}']).status !== 0) {
    t.skip('Local disposable postgres:16-alpine image or Docker is unavailable.');
    return;
  }
  const password = randomUUID().replace(/-/g, '').repeat(2);
  const container = dockerOutput(['run', '--pull=never', '--rm', '--detach', '--publish', '127.0.0.1::5432',
    '--env', `POSTGRES_PASSWORD=${password}`, '--env', 'POSTGRES_DB=lingualoop_modules_test', IMAGE]);
  t.after(() => { dockerOutput(['stop', container]); });
  const port = Number(dockerOutput(['port', container, '5432/tcp']).split(':').at(-1));
  assert.ok(Number.isInteger(port) && port > 0);
  const config = { host: '127.0.0.1', port, database: 'lingualoop_modules_test', user: 'postgres', password, connectionTimeoutMillis: 1_000 };
  const client = await connectWhenReady(config);
  assert.equal(await runLinguaLoopMigrations(client, path.resolve(__dirname, '../../db/migrations')), 22);
  const pool = new Pool(config);
  t.after(() => pool.end());
  const executor = createLinguaLoopQueryExecutor(config, pool);
  const repo = new ModuleStore(executor);
  const [owner, otherTeacher, student, otherStudent] = Array.from({ length: 4 }, () => randomUUID());
  for (const [id, role] of [[owner, 'teacher'], [otherTeacher, 'teacher'], [student, 'student'], [otherStudent, 'student']]) {
    await pool.query(`INSERT INTO lingualoop_accounts (id, issuer, subject, email, role)
      VALUES ($1::uuid, 'local', $1::uuid::text, $2, $3)`, [id, `${id}@example.test`, role]);
  }

  const common = { prompt: 'Think about the pond.', imageConcept: 'A frog beside a pond' };
  const input = { title: 'Unit 5', sections: [
    { id: '5.2', title: 'At the pond', activities: [
      { ...common, type: 'match-pictures-words', pairs: [{ word: 'frog', imageConcept: 'A frog' }, { word: 'pond', imageConcept: 'A pond' }] },
      { ...common, type: 'build-sentence', tokens: ['The', 'frog', 'swims.'] },
      { ...common, type: 'fill-blank', sentence: 'The ___ swims.', acceptedAnswers: ['frog'] },
      { ...common, type: 'read-choose', passage: 'The frog swims.', options: ['Frog', 'Duck'], correctIndex: 0 },
    ] },
    { id: '5.1', title: 'At the pond', activities: [
      { ...common, type: 'listen-decide', readAloud: 'The frog swims.', statement: 'The frog flies.', correctAnswer: false },
      { ...common, type: 'reveal-card', answer: 'The frog swims.' },
      { ...common, type: 'look-write', acceptedAnswers: ['the frog swims'] },
    ] },
    { id: '5.3', title: 'No exercises requested', activities: [] },
  ] };
  const failAfterFirstActivity = new ModuleStore({
    query: executor.query,
    withTransaction: work => executor.withTransaction(tx => {
      let inserts = 0;
      return work({ query: (sql, args) => /INSERT INTO lingualoop_module_activities\b/.test(sql) && ++inserts === 2
        ? tx.query('SELECT 1 / 0', []) : tx.query(sql, args) });
    }),
  });
  assert.deepEqual(await failAfterFirstActivity.saveDraft(owner, input), unavailable);
  assert.deepEqual(await repo.listOwned(owner), ok([]));
  assert.deepEqual(await repo.saveDraft(student, input), notFound);

  const assets = input.sections.flatMap(section => section.activities.flatMap((activity, activityIndex) =>
    (activity.type === 'match-pictures-words' ? activity.pairs.map((_, i) => `picture-${i + 1}`) : ['activity'])
      .map((target, slot) => ({ sectionId: section.id, activityIndex, target, mime: 'image/jpeg',
    bytes: Buffer.from([0xff, 0xd8, Number(section.id.at(-1)), activityIndex, slot, 0xff, 0xd9]) }))));
  const failAfterFirstVisual = new ModuleStore({
    query: executor.query,
    withTransaction: work => executor.withTransaction(tx => {
      let inserts = 0;
      return work({ query: (sql, args) => /INSERT INTO lingualoop_module_visuals\b/.test(sql) && ++inserts === 2
        ? tx.query('SELECT 1 / 0', []) : tx.query(sql, args) });
    }),
  });
  assert.deepEqual(await failAfterFirstVisual.saveDraft(owner, input, assets), unavailable);
  assert.deepEqual(await repo.listOwned(owner), ok([]));
  assert.equal((await pool.query('SELECT count(*)::int AS total FROM lingualoop_module_visuals')).rows[0].total, 0);

  const draft = value(await repo.saveDraft(owner, input));
  const ids = draft.sections.flatMap(section => section.activities.map(activity => activity.id));
  assert.equal(new Set(ids).size, 7);
  assert.deepEqual(draft.sections.map(section => ({ ...section, activities: section.activities.map(({ id, ...content }) => content) })), input.sections);
  assert.deepEqual(await repo.getOwned(owner, draft.id), ok(draft));
  assert.deepEqual(await repo.getOwned(otherTeacher, draft.id), notFound);
  assert.deepEqual(await repo.listOwned(otherTeacher), ok([]));
  assert.deepEqual(await repo.listPublished(), ok([]));
  assert.deepEqual(await repo.getPublished(draft.id), notFound);
  assert.deepEqual(await repo.getPublishedForService(draft.id), notFound);
  assert.deepEqual(await repo.publish(otherTeacher, draft.id), notFound);
  assert.deepEqual(await repo.appendAttempt(student, draft.id, ids[0]), notFound);
  assert.deepEqual(await repo.listOwnAttempts(student, draft.id), ok([]));

  const published = value(await repo.publish(owner, draft.id));
  assert.equal(published.state, 'published');
  assert.equal(new Date(published.publishedAt).toISOString(), published.publishedAt);
  assert.deepEqual(await repo.publish(owner, draft.id), notFound);
  assert.deepEqual(await repo.listPublished(), ok([published]));
  assert.deepEqual(await repo.getPublishedForService(draft.id), ok({ ...published, sections: draft.sections }));
  assert.deepEqual(await repo.getPublished(draft.id), ok({ ...published, sections: draft.sections.map(section => ({
    ...section, activities: section.activities.map(({ id, type }) => ({ id, type })),
  })) }));

  assert.deepEqual(await repo.appendAttempt(owner, draft.id, ids[0], 0), notFound);
  assert.deepEqual(await repo.appendAttempt(student, randomUUID(), ids[0], 0), notFound);
  const first = value(await repo.appendAttempt(student, draft.id, ids[0]));
  const second = value(await repo.appendAttempt(student, draft.id, ids[0], 0));
  const third = value(await repo.appendAttempt(student, draft.id, ids[4], 1));
  const other = value(await repo.appendAttempt(otherStudent, draft.id, ids[0], 0.5));
  assert.deepEqual([first.score, second.score, third.score, other.score], [null, 0, 1, 0.5]);
  assert.equal(new Set([first.id, second.id, third.id, other.id]).size, 4);
  assert.deepEqual(await repo.listOwnAttempts(student, draft.id), ok([first, second, third]));
  assert.deepEqual(await repo.listOwnAttempts(student, draft.id, ids[0]), ok([first, second]));
  assert.deepEqual(await repo.listOwnAttempts(otherStudent, draft.id), ok([other]));
  assert.deepEqual(await repo.listOwnAttempts(owner, draft.id), ok([]));
  assert.deepEqual(await repo.getPublishedVisual(draft.id, ids[0], 'activity'), notFound);

  const illustrated = value(await repo.saveDraft(owner, input, assets));
  const [matching, sentence] = illustrated.sections[0].activities;
  assert.deepEqual(await repo.getPublishedVisual(illustrated.id, matching.id, 'activity'), notFound);
  const ownerVisual = assets.find(item => item.sectionId === illustrated.sections[0].id && item.activityIndex === 0 && item.target === 'picture-1');
  assert.deepEqual(await repo.getOwnedVisual(owner, illustrated.id, matching.id, 'picture-1'), ok({ bytes: ownerVisual.bytes, mime: ownerVisual.mime }));
  assert.deepEqual(await repo.getOwnedVisual(otherTeacher, illustrated.id, matching.id, 'picture-1'), notFound);
  assert.deepEqual(await repo.getOwnedVisual(owner, draft.id, matching.id, 'picture-1'), notFound);
  value(await repo.publish(owner, illustrated.id));
  for (const { sectionId, activityIndex, target, bytes, mime } of assets) {
    const { id, type } = illustrated.sections.find(section => section.id === sectionId).activities[activityIndex];
    const retired = type === 'reveal-card' || type === 'look-write';
    assert.deepEqual(await repo.getPublishedVisual(illustrated.id, id, target), retired ? notFound : ok({ bytes, mime }));
    if (retired) assert.deepEqual(await repo.getOwnedVisual(owner, illustrated.id, id, target), ok({ bytes, mime }));
  }
  assert.deepEqual(await repo.getPublishedVisual(draft.id, matching.id, 'activity'), notFound);
  assert.deepEqual(await repo.getPublishedVisual(illustrated.id, ids[0], 'activity'), notFound);
  assert.deepEqual(await repo.getPublishedVisual(illustrated.id, sentence.id, 'picture-1'), notFound);
  assert.deepEqual(await repo.getPublishedVisual(illustrated.id, matching.id, 'picture-3'), notFound);
  assert.deepEqual(await repo.getPublishedVisual(illustrated.id, matching.id, 'activity'), notFound);
  const learner = value(await repo.getPublished(illustrated.id));
  assert.deepEqual(learner.sections[0].activities[0], { id: matching.id, type: matching.type });
  assert.doesNotMatch(JSON.stringify(learner), /imageConcept|bytes|A frog beside a pond/);

  await t.test('an owner can edit and replace an image without publishing, but others and published edits are refused', async () => {
    const editable = value(await repo.saveDraft(owner, input, assets));
    const activity = editable.sections[0].activities[3];
    const replacement = { bytes: await sharp({ create: { width: 8, height: 6, channels: 3, background: '#405c72' } }).jpeg().toBuffer(), mime: 'image/jpeg' };
    assert.deepEqual(await repo.editDraftActivity(otherTeacher, editable.id, activity.id, 'Not the owner'), notFound);
    const updated = value(await repo.editDraftActivity(owner, editable.id, activity.id, 'Which animal swims?', ['Duck', 'Frog'], replacement, 'activity', 1));
    assert.equal(updated.state, 'draft');
    assert.equal(updated.publishedAt, null);
    assert.equal(updated.sections[0].activities[3].prompt, 'Which animal swims?');
    assert.equal(updated.sections[0].activities[3].correctIndex, 1);
    assert.deepEqual(updated.sections[0].activities[3].options, ['Duck', 'Frog']);
    assert.deepEqual(await repo.getOwnedVisual(owner, editable.id, activity.id, 'activity'), ok(replacement));
    assert.deepEqual(await repo.getPublishedVisual(editable.id, activity.id, 'activity'), notFound);
    value(await repo.publish(owner, editable.id));
    assert.deepEqual(await repo.editDraftActivity(owner, editable.id, activity.id, 'Too late'), notFound);
    assert.equal(value(await repo.getPublishedForService(editable.id)).sections[0].activities[3].prompt, 'Which animal swims?');
  });

  await t.test('edits activity-specific text only on private drafts and persists valid content', async () => {
    const draft = value(await repo.saveDraft(owner, input, assets));
    const [, , blank, read] = draft.sections[0].activities;
    const [listen] = draft.sections[1].activities;
    const edit = (activity, content) => repo.editDraftActivity(owner, draft.id, activity.id, activity.prompt,
      undefined, undefined, 'activity', undefined, content);
    assert.deepEqual(await edit(blank, { sentence: 'The ____ swims.' }), { status: 'invalid-input' });
    assert.deepEqual(await edit(read, { statement: 'Not a reading field.' }), { status: 'invalid-input' });
    assert.equal(value(await edit(blank, { sentence: 'The ___ hops.' })).sections[0].activities[2].sentence, 'The ___ hops.');
    assert.equal(value(await edit(read, { passage: 'The duck swims.' })).sections[0].activities[3].passage, 'The duck swims.');
    const updated = value(await edit(listen, { readAloud: 'The duck swims.', statement: 'The duck flies.' }));
    assert.equal(updated.sections[1].activities[0].readAloud, 'The duck swims.');
    assert.equal(updated.sections[1].activities[0].statement, 'The duck flies.');
    assert.deepEqual(await repo.getPublishedForService(draft.id), notFound);
    value(await repo.publish(owner, draft.id));
    assert.deepEqual(await edit(read, { passage: 'Cannot edit published text.' }), notFound);
    assert.equal(value(await repo.getPublishedForService(draft.id)).sections[0].activities[3].passage, 'The duck swims.');
  });

  await t.test('synthetic DOCX through validated generation, illustrated drafts, explicit publication and scores', async () => {
    const sourceText = 'The fox sleeps under a red tree.';
    const file = docx(word(['UNIT 5', '5.1 Forest animals', sourceText, '5.2 At the farm', 'The cow walks across the field.'].map(text => paragraph(text)).join('')));
    const generationCalls = [], imageCalls = [];
    const jpeg = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#bd5424' } }).jpeg().toBuffer();
    const svc = new ModuleService(repo, { async generate({ sectionId, sourceText, slots }) {
      generationCalls.push({ sectionId, sourceText });
      return { sectionId, activities: slots.map(({ id, type }) => ({ id, type,
        evidence: 'The fox sleeps under a red tree.', prompt: 'Name the animal.', imageConcept: 'Woodland animal by an autumn tree.',
        sentence: 'The ___ sleeps under a red tree.', acceptedAnswers: ['fox'],
      })) };
    } }, { async generate(concept) { imageCalls.push(concept); return { bytes: jpeg, mime: 'image/jpeg' }; } });
    assert.deepEqual(await svc.inspect(file), { title: 'UNIT 5', sections: [{ id: '5.1', title: 'Forest animals', text: sourceText }, { id: '5.2', title: 'At the farm', text: 'The cow walks across the field.' }] });
    assert.deepEqual(generationCalls, []);
    const generated = await svc.generate(owner, file, [{ sectionId: '5.1', counts: { 'fill-blank': 2 } }, { sectionId: '5.2', counts: {} }]);
    assert.deepEqual(generationCalls, [{ sectionId: '5.1', sourceText }]);
    assert.equal(imageCalls.length, 1, 'identical illustrations deduplicated in the run');
    assert.deepEqual(generated.sections.map(row => row.counts), [{ 'fill-blank': 2 }, {}]);
    assert.doesNotMatch(JSON.stringify(generated), /acceptedAnswers|sourceText|The fox sleeps|imageConcept|Woodland animal/);
    const [main, untouched] = generated.sections[0].activities;
    assert.notEqual(main.id, untouched.id);
    assert.deepEqual((await svc.visual(owner, 'teacher', generated.id, main.id, 'activity')).bytes, jpeg);
    const notVisible = error => error.getStatus() === 404;
    await assert.rejects(svc.publish(otherTeacher, generated.id), notVisible);
    await assert.rejects(svc.learnerDetail(student, generated.id), notVisible);
    await assert.rejects(svc.visual(student, 'student', generated.id, main.id, 'activity'), notVisible);
    assert.equal((await svc.listPublished()).some(row => row.id === generated.id), false);
    await svc.publish(owner, generated.id);
    assert.equal((await svc.listPublished()).some(row => row.id === generated.id), true);
    assert.deepEqual((await svc.visual(student, 'student', generated.id, main.id, 'activity')).bytes, jpeg);
    assert.equal((await svc.attempt(student, generated.id, main.id, { text: 'Wolf' })).score, 0);
    assert.equal((await svc.attempt(student, generated.id, main.id, { text: 'Fox' })).score, 100);
    const lesson = await svc.learnerDetail(student, generated.id);
    assert.deepEqual(lesson.sections[0].activities.map(activity => activity.progress), [
      { completed: true, attempts: 2, firstScore: 0, bestScore: 100 },
      { completed: false, attempts: 0, firstScore: null, bestScore: null },
    ]);
    assert.deepEqual(lesson.sections[1].activities, []);
    assert.equal((await svc.learnerDetail(otherStudent, generated.id)).sections[0].activities[0].progress.attempts, 0);
    const sections = [
      { id: '5.1', title: 'Forest animals', completed: 1, total: 2 },
      { id: '5.2', title: 'At the farm', completed: 0, total: 0 },
    ];
    assert.deepEqual((await svc.listPublished(student)).find(row => row.id === generated.id).completion, { completed: 1, total: 2, sections });
    assert.deepEqual((await svc.listPublished(otherStudent)).find(row => row.id === generated.id).completion,
      { completed: 0, total: 2, sections: sections.map(section => ({ ...section, completed: 0 })) });
  });
});
