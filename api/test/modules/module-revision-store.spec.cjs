const test = require('node:test');
const assert = require('node:assert/strict');
const { ModuleRevisionStore } = require('../../dist/modules/module-revision-store.js');

const teacher = '123e4567-e89b-42d3-a456-426614174001';
const predecessor = '123e4567-e89b-42d3-a456-426614174002';
const draft = '123e4567-e89b-42d3-a456-426614174003';

test('creates one copy-on-write draft, copies sections, payloads and visuals but never attempts', async () => {
  const calls = [];
  const executor = { async withTransaction(run) { return run({ async query(sql, parameters) {
    calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), parameters });
    if (sql.includes('SELECT id, title FROM lingualoop_modules')) return { rows: [{ id: predecessor, title: 'Unit' }] };
    if (sql.includes('WHERE revision_of =')) return { rows: [] };
    if (sql.includes('INSERT INTO lingualoop_modules')) return { rows: [{ id: draft }] };
    if (sql.includes('SELECT section_id')) return { rows: [{ section_id: '1', title: 'Topic', position: 0 }] };
    if (sql.includes('SELECT id, position, type, payload')) return { rows: [{ id: predecessor, position: 0, type: 'fill-blank', payload: { prompt: 'Fill', sentence: 'We ___.', acceptedAnswers: ['go'], imageConcept: 'people' } }] };
    if (sql.includes('INSERT INTO lingualoop_module_activities')) return { rows: [{ id: draft }] };
    return { rows: [] };
  } }); } };
  const result = await new ModuleRevisionStore(executor).createDraft(teacher, predecessor);
  assert.equal(result.status, 'ok');
  assert.equal(result.value.id, draft);
  assert.ok(calls.some(call => call.sql.includes("type NOT IN ('look-write', 'retired-look-write', 'reveal-card')")));
  assert.ok(calls.some(call => call.sql.startsWith('INSERT INTO lingualoop_module_visuals')));
  assert.ok(calls.every(call => !/INSERT INTO lingualoop_module_attempts|DELETE FROM lingualoop_module_attempts|UPDATE lingualoop_module_activities SET payload/.test(call.sql)));
  assert.ok(calls.some(call => call.parameters.includes(predecessor)));
});

test('returns an existing successor instead of creating another revision', async () => {
  let inserts = 0;
  const executor = { async withTransaction(run) { return run({ async query(sql) {
    if (sql.includes('SELECT id, title FROM lingualoop_modules')) return { rows: [{ id: predecessor, title: 'Unit' }] };
    if (sql.includes('WHERE revision_of =')) return { rows: [{ id: draft, state: 'draft' }] };
    if (sql.includes('INSERT INTO lingualoop_modules')) inserts++;
    return { rows: [] };
  } }); } };
  const result = await new ModuleRevisionStore(executor).createDraft(teacher, predecessor);
  assert.equal(result.status, 'ok');
  assert.equal(result.value.id, draft);
  assert.equal(inserts, 0);
});

test('publishes only an owned revision and binds all input values', async () => {
  const calls = [];
  const executor = { async withTransaction(run) { return run({ async query(sql, parameters) {
    calls.push({ sql, parameters });
    return sql.includes('SELECT id, revision_of') ? { rows: [{ id: draft, revision_of: predecessor }] } : { rows: [] };
  } }); } };
  const result = await new ModuleRevisionStore(executor).publish(teacher, draft);
  assert.deepEqual(result, { status: 'ok', value: { id: draft, predecessorId: predecessor } });
  assert.deepEqual(calls.at(-1).parameters, [draft, teacher]);
});
