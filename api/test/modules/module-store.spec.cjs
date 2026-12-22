const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const OWNER = '123e4567-e89b-42d3-a456-426614174001';
const STUDENT = '123e4567-e89b-42d3-a456-426614174002';
const OTHER = '123e4567-e89b-42d3-a456-426614174003';
const MODULE = '123e4567-e89b-42d3-a456-426614174004';
const ACTIVITY = '123e4567-e89b-42d3-a456-426614174005';
const SECOND = '123e4567-e89b-42d3-a456-426614174006';
const AT = '2026-01-20T12:00:00.000Z';
const title = "Unit 5: It's a question!";
const activity = { type: 'fill-blank', prompt: 'Fill in the gap.', imageConcept: 'Friends at a park', sentence: 'We ___ friends.', acceptedAnswers: ['are'] };
const draft = { title, sections: [
  { id: '5.2', title: 'Speaking', activities: [activity, activity] },
  { id: '5.1', title: 'Speaking', activities: [] },
] };
const missing = { status: 'not-found' };
const invalid = { status: 'invalid-input' };
const unavailable = { status: 'unavailable' };
const ok = value => ({ status: 'ok', value });
const summary = state => ({ id: MODULE, title, state, createdAt: AT, publishedAt: state === 'published' ? AT : null });
const moduleRow = state => ({ id: MODULE, title, state, created_at: new Date(AT), published_at: state === 'published' ? new Date(AT) : null });
const normalize = sql => sql.replace(/\s+/g, ' ').trim();

function store(query, withTransaction) {
  const { ModuleStore } = require('../../dist/modules/module-store.js');
  return new ModuleStore({ query, withTransaction });
}

test('019 is an additive registered migration with normalized foreign keys, uniqueness and ordered attempts', async () => {
  const { loadMigrations } = require('../../dist/db/migrate.js');
  const migrations = await loadMigrations(path.resolve(__dirname, '../../db/migrations'));
  assert.deepEqual(migrations.slice(-3).map(row => row.name), ['020_module_revisions.sql', '021_module_objective_practice.sql', '022_retire_module_look_write.sql']);
  const sql = normalize(migrations.find(item => item.name === '019_modules.sql').sql.replace(/--[^\r\n]*/g, ''));
  assert.doesNotMatch(sql, /\b(?:ALTER TABLE|DROP|TRUNCATE|UPDATE|DELETE FROM)\b/i);
  assert.match(sql, /teacher_id UUID NOT NULL REFERENCES lingualoop_accounts/);
  assert.match(sql, /CHECK \(\(state = 'published'\) = \(published_at IS NOT NULL\)\)/);
  assert.match(sql, /PRIMARY KEY \(module_id, section_id\)/);
  assert.match(sql, /UNIQUE \(module_id, position\)/);
  assert.match(sql, /id UUID PRIMARY KEY DEFAULT gen_random_uuid\(\)/);
  assert.match(sql, /FOREIGN KEY \(module_id, section_id\) REFERENCES lingualoop_module_sections/);
  assert.match(sql, /UNIQUE \(module_id, section_id, position\)/);
  assert.match(sql, /student_id UUID NOT NULL REFERENCES lingualoop_accounts/);
  assert.match(sql, /activity_id UUID NOT NULL REFERENCES lingualoop_module_activities/);
  assert.match(normalize(migrations.find(item => item.name === '020_module_revisions.sql').sql), /ADD COLUMN revision_of UUID REFERENCES lingualoop_modules/);
  assert.match(sql, /BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY/);
  assert.match(sql, /\(student_id, activity_id, created_at, id\)/);
  assert.match(sql, /CREATE TABLE lingualoop_module_visuals \( activity_id UUID NOT NULL REFERENCES lingualoop_module_activities/);
  assert.match(sql, /mime TEXT NOT NULL CHECK \(mime = 'image\/jpeg'\)/);
  assert.match(sql, /bytes BYTEA NOT NULL CHECK \(octet_length\(bytes\) BETWEEN 1 AND 1048576\)/);
  assert.match(sql, /PRIMARY KEY \(activity_id, target\)/);
});

test('saves a draft through one transaction, preserves supplied section/activity order, assigns IDs, and binds all values', async () => {
  const calls = [];
  let committed = false;
  const repo = store(async () => assert.fail('save escaped its transaction'), async work => {
    const result = await work({ async query(sql, args) {
      calls.push([normalize(sql), args]);
      if (/INSERT INTO lingualoop_modules\b/.test(sql)) return { rows: [moduleRow('draft')] };
      if (/INSERT INTO lingualoop_module_activities\b/.test(sql)) return { rows: [{ id: args[2] === 0 ? ACTIVITY : SECOND }] };
      return { rows: [] };
    } });
    committed = true;
    return result;
  });
  assert.deepEqual(await repo.saveDraft(OWNER, draft), ok({ ...summary('draft'), sections: [
    { ...draft.sections[0], activities: [{ ...activity, id: ACTIVITY }, { ...activity, id: SECOND }] },
    draft.sections[1],
  ] }));
  assert.equal(committed, true);
  assert.deepEqual(calls.map(([, args]) => args), [
    [OWNER, title], [MODULE, '5.2', 'Speaking', 0],
    [MODULE, '5.2', 0, 'fill-blank', JSON.stringify({ prompt: activity.prompt, imageConcept: activity.imageConcept, sentence: activity.sentence, acceptedAnswers: ['are'] })],
    [MODULE, '5.2', 1, 'fill-blank', JSON.stringify({ prompt: activity.prompt, imageConcept: activity.imageConcept, sentence: activity.sentence, acceptedAnswers: ['are'] })],
    [MODULE, '5.1', 'Speaking', 1],
  ]);
  assert.match(calls[0][0], /FROM lingualoop_accounts WHERE id = \$1 AND role = 'teacher'/);
  assert.ok(calls.every(([sql]) => !sql.includes(title) && !sql.includes('We ___ friends.')));
});

test('rejects duplicate or invalid numbered sections and non-persistable source or payload fields before any database call', async () => {
  const repo = store(async () => assert.fail('unexpected query'), async () => assert.fail('unexpected transaction'));
  for (const input of [
    { ...draft, filename: 'UNIT 5.docx' }, { ...draft, docx: Buffer.from('fake') },
    { ...draft, sections: [draft.sections[0], draft.sections[0]] },
    { ...draft, sections: [{ ...draft.sections[0], id: 'intro' }] },
    { ...draft, sections: [{ ...draft.sections[0], text: 'extracted source' }] },
    ...[
      { ...activity, evidence: 'source excerpt from generator' },
      { ...activity, sourceText: 'extracted source' },
      { ...activity, acceptedAnswers: [] },
      { ...activity, type: 'conversation' },
      { type: 'read-choose', prompt: 'Choose.', imageConcept: 'A pond', passage: 'Here it is.', options: ['Here', 'There'], correctIndex: 2 },
    ].map(item => ({ ...draft, sections: [{ ...draft.sections[0], activities: [item] }] })),
  ]) assert.deepEqual(await repo.saveDraft(OWNER, input), invalid);
  assert.deepEqual(await repo.saveDraft('not-an-owner', draft), invalid);
});

test('activity write failure rolls back all draft writes on the injected pool and returns no diagnostic', async () => {
  const { ModuleStore } = require('../../dist/modules/module-store.js');
  const { createLinguaLoopQueryExecutor } = require('../../dist/db/postgres.js');
  const events = [];
  const persisted = [];
  const pending = [];
  const db = createLinguaLoopQueryExecutor({ host: '127.0.0.1', port: 5432, password: 'a'.repeat(64) }, {
    async query() { assert.fail('save escaped its transaction'); },
    async end() { assert.fail('store closed injected pool'); },
    async connect() { return {
      async query(sql) {
        events.push(normalize(sql).split(' ').slice(0, 3).join(' '));
        if (sql === 'ROLLBACK') pending.length = 0;
        if (sql === 'COMMIT') persisted.push(...pending);
        if (/INSERT INTO lingualoop_modules\b/.test(sql)) { pending.push(MODULE); return { rows: [moduleRow('draft')] }; }
        if (/INSERT INTO lingualoop_module_sections\b/.test(sql)) pending.push('5.2');
        if (/INSERT INTO lingualoop_module_activities\b/.test(sql)) throw Error('private diagnostic: teacher / bindings');
        return { rows: [] };
      },
      release() { events.push('release'); },
    }; },
  });
  assert.deepEqual(await new ModuleStore(db).saveDraft(OWNER, draft), unavailable);
  assert.deepEqual(events, ['BEGIN', 'INSERT INTO lingualoop_modules', 'INSERT INTO lingualoop_module_sections', 'INSERT INTO lingualoop_module_activities', 'ROLLBACK', 'release']);
  assert.deepEqual([persisted, pending], [[], []]);
});

test('only the owner can discover and publish a draft; published browsing never selects activity secrets', async () => {
  let state = 'draft';
  const repo = store(async (raw, args) => {
    const sql = normalize(raw);
    if (sql.startsWith('UPDATE')) {
      assert.match(sql, /WHERE id = \$2 AND teacher_id = \$1 AND state = 'draft'/);
      if (args[0] !== OWNER || args[1] !== MODULE || state !== 'draft') return { rows: [] };
      state = 'published';
      return { rows: [moduleRow(state)] };
    }
    if (/WHERE teacher_id/.test(sql)) {
      assert.match(sql, /WHERE teacher_id = \$1[\s\S]+NOT EXISTS/);
      return { rows: args[0] === OWNER ? [moduleRow(state)] : [] };
    }
    assert.match(sql, /WHERE state = 'published'[\s\S]+NOT EXISTS[\s\S]+ORDER BY published_at DESC, id/);
    assert.deepEqual(args, []);
    assert.doesNotMatch(sql, /payload|activities|SELECT \*/);
    return { rows: state === 'published' ? [moduleRow(state)] : [] };
  });
  assert.deepEqual(await repo.listOwned(OWNER), ok([summary('draft')]));
  assert.deepEqual(await repo.listOwned(OTHER), ok([]));
  assert.deepEqual(await repo.listPublished(), ok([]));
  assert.deepEqual(await repo.publish(OTHER, MODULE), missing);
  assert.deepEqual(await repo.listPublished(), ok([]));
  assert.deepEqual(await repo.publish(OWNER, MODULE), ok(summary('published')));
  assert.deepEqual(await repo.publish(OWNER, MODULE), missing);
  assert.deepEqual(await repo.listPublished(), ok([summary('published')]));
});

test('append validates every target section and module activity budget before inserting any payload', async () => {
  const writes = [];
  const query = async (raw, args) => {
    const sql = normalize(raw);
    if (sql.startsWith('SELECT id FROM lingualoop_modules')) return { rows: [{ id: MODULE }] };
    if (sql.includes('FROM lingualoop_module_sections')) return { rows: args[1] === '5.1' ? [{ section_id: '5.1' }] : [] };
    if (/INSERT INTO lingualoop_module_activities/.test(sql)) writes.push(sql);
    return { rows: [] };
  };
  const repo = store(() => { throw new Error('root query not used'); }, async work => work({ query }));
  const activities = [{ type: 'fill-blank', prompt: 'Fill it.', imageConcept: 'Blue bird', sentence: 'A ___ sings.', acceptedAnswers: ['bird'] }];
  const assets = [{ sectionId: '5.1', activityIndex: 0, target: 'activity', mime: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) },
    { sectionId: '5.2', activityIndex: 0, target: 'activity', mime: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) }];
  assert.deepEqual(await repo.appendDraftActivities(OWNER, MODULE, [
    { id: '5.1', title: 'One', activities }, { id: '5.2', title: 'Missing', activities },
  ], assets), { status: 'invalid-input' });
  assert.deepEqual(writes, []);
});

test('detail gates by owner or publication, reconstructs ordered sections, and keeps answer keys behind an explicit service-only method', async () => {
  let state = 'draft';
  const repo = store(async (raw, args) => {
    const sql = normalize(raw);
    assert.match(sql, /ORDER BY s.position, a.position/);
    const owned = /m.teacher_id = \$2/.test(sql);
    const privatePayload = /a.payload/.test(sql);
    if (!owned) assert.match(sql, /m.state = 'published'/);
    if (args[0] !== MODULE || (owned ? args[1] !== OWNER : state !== 'published')) return { rows: [] };
    return { rows: [
      { ...moduleRow(state), section_id: '5.2', section_title: 'Speaking', activity_id: ACTIVITY, activity_type: activity.type,
        ...(privatePayload ? { payload: Object.fromEntries(Object.entries(activity).slice(1)) } : {}) },
      { ...moduleRow(state), section_id: '5.1', section_title: 'Speaking', activity_id: null },
    ] };
  });
  const sections = [
    { ...draft.sections[0], activities: [{ ...activity, id: ACTIVITY }] }, draft.sections[1],
  ];
  assert.deepEqual(await repo.getOwned(OTHER, MODULE), missing);
  assert.deepEqual(await repo.getOwned(OWNER, MODULE), ok({ ...summary('draft'), sections }));
  assert.deepEqual(await repo.getPublished(MODULE), missing);
  assert.deepEqual(await repo.getPublishedForService(MODULE), missing);
  state = 'published';
  assert.deepEqual(await repo.getPublished(MODULE), ok({ ...summary('published'), sections: [
    { ...sections[0], activities: [{ id: ACTIVITY, type: activity.type }] }, sections[1],
  ] }));
  assert.deepEqual(await repo.getPublishedForService(MODULE), ok({ ...summary('published'), sections }));
});

test('only published activities accept append-only attempts; private history binds student and optionally activity, with stable ordering', async () => {
  let published = false;
  const rows = [];
  const repo = store(async (raw, args) => {
    const sql = normalize(raw);
    if (sql.startsWith('INSERT')) {
      assert.match(sql, /INSERT INTO lingualoop_module_attempts \(student_id, activity_id, score\)/);
      assert.match(sql, /a.id = \$2 AND m.id = \$3 AND m.state = 'published'/);
      assert.match(sql, /student.id = \$1 AND student.role = 'student'/);
      const [student_id, activity_id, moduleId, score] = args;
      if (!published || moduleId !== MODULE || activity_id !== ACTIVITY || student_id === OWNER) return { rows: [] };
      const row = { id: String(rows.length + 1), student_id, activity_id, score, created_at: new Date(AT) };
      rows.push(row);
      return { rows: [row] };
    }
    assert.match(sql, /t.student_id = \$1 AND m.id = \$2 AND m.state = 'published'/);
    assert.match(sql, /\(\$3::uuid IS NULL OR t.activity_id = \$3\) ORDER BY t.created_at, t.id/);
    return { rows: rows.filter(row => row.student_id === args[0] && args[1] === MODULE && (args[2] === null || row.activity_id === args[2])) };
  });
  const attempt = (id, score) => ({ id, activityId: ACTIVITY, score, createdAt: AT });
  assert.deepEqual(await repo.appendAttempt(STUDENT, MODULE, ACTIVITY), missing);
  published = true;
  assert.deepEqual(await repo.appendAttempt(OWNER, MODULE, ACTIVITY), missing);
  assert.deepEqual(await repo.appendAttempt(STUDENT, OTHER, ACTIVITY), missing);
  assert.deepEqual(await repo.appendAttempt(STUDENT, MODULE, ACTIVITY, Infinity), invalid);
  assert.deepEqual(await repo.appendAttempt(STUDENT, MODULE, ACTIVITY), ok(attempt('1', null)));
  assert.deepEqual(await repo.appendAttempt(STUDENT, MODULE, ACTIVITY, 0), ok(attempt('2', 0)));
  assert.deepEqual(await repo.appendAttempt(OTHER, MODULE, ACTIVITY, 0.5), ok(attempt('3', 0.5)));
  assert.deepEqual(await repo.listOwnAttempts(STUDENT, MODULE), ok([attempt('1', null), attempt('2', 0)]));
  assert.deepEqual(await repo.listOwnAttempts(STUDENT, MODULE, ACTIVITY), ok([attempt('1', null), attempt('2', 0)]));
  assert.deepEqual(await repo.listOwnAttempts(STUDENT, MODULE, SECOND), ok([]));
  assert.deepEqual(await repo.listOwnAttempts(OTHER, MODULE), ok([attempt('3', 0.5)]));
  assert.deepEqual(await repo.listOwnAttempts(OWNER, MODULE), ok([]));
});

const match = { type: 'match-pictures-words', prompt: 'Match the pictures.', imageConcept: 'A private main concept',
  pairs: [{ word: 'frog', imageConcept: 'A private frog concept' }, { word: 'duck', imageConcept: 'A private duck concept' }] };
const illustratedDraft = { title, sections: [
  { id: '5.2', title: 'Speaking', activities: [activity, match] },
  { id: '5.1', title: 'Speaking', activities: [] },
] };
const bytes = marker => Buffer.from([0xff, 0xd8, marker, 0xff, 0xd9]);
const asset = (activityIndex, target, marker = 1) => ({ sectionId: '5.2', activityIndex, target, mime: 'image/jpeg', bytes: bytes(marker) });
const visuals = [asset(1, 'picture-2', 4), asset(0, 'activity', 1), asset(1, 'picture-1', 3)];

test('stores complete visual assets on the durable activity ID in the draft transaction, separately from JSON', async () => {
  const calls = [];
  const repo = store(async () => assert.fail('save escaped its transaction'), async work => work({ async query(raw, args) {
    const sql = normalize(raw);
    calls.push([sql, args]);
    if (sql.startsWith('INSERT INTO lingualoop_modules ')) return { rows: [moduleRow('draft')] };
    if (sql.startsWith('INSERT INTO lingualoop_module_activities ')) return { rows: [{ id: args[2] === 0 ? ACTIVITY : SECOND }] };
    return { rows: [] };
  } }));
  const result = await repo.saveDraft(OWNER, illustratedDraft, visuals);
  assert.deepEqual(result, ok({ ...summary('draft'), sections: [
    { ...illustratedDraft.sections[0], activities: [{ ...activity, id: ACTIVITY }, { ...match, id: SECOND }] },
    illustratedDraft.sections[1],
  ] }));
  const inserts = calls.filter(([sql]) => sql.startsWith('INSERT INTO lingualoop_module_visuals '));
  assert.ok(inserts.every(([sql]) => /\(activity_id, target, mime, bytes\) VALUES \(\$1, \$2, \$3, \$4\)/.test(sql)));
  assert.deepEqual(inserts.map(([, args]) => args).sort((a, b) => a[3][2] - b[3][2]), [
    [ACTIVITY, 'activity', 'image/jpeg', bytes(1)],
    [SECOND, 'picture-1', 'image/jpeg', bytes(3)], [SECOND, 'picture-2', 'image/jpeg', bytes(4)],
  ]);
});

test('rejects incomplete, duplicate, misaddressed and out-of-budget visual sets without touching the executor', async () => {
  const repo = store(async () => assert.fail('unexpected query'), async () => assert.fail('unexpected transaction'));
  const [first, ...rest] = visuals;
  const withFirst = patch => [{ ...first, ...patch }, ...rest];
  const limits = { maxCount: 48 * 33, maxBytes: 1024 * 1024, maxTotalBytes: 64 * 1024 * 1024 };
  const tooMany = Array.from({ length: limits.maxCount + 1 }, () => first);
  const atMaxBytes = Buffer.alloc(limits.maxBytes);
  const overTotalCount = Math.floor(limits.maxTotalBytes / limits.maxBytes) + 1;
  const manyMatches = { title, sections: Array.from({ length: 3 }, (_, i) => ({
    id: `5.${i + 1}`, title, activities: Array.from({ length: 12 }, () => match),
  })) };
  const overBudget = manyMatches.sections.flatMap(section => section.activities.flatMap((_, activityIndex) =>
    ['picture-1', 'picture-2'].map(target => ({ ...asset(activityIndex, target), sectionId: section.id }))));
  assert.ok(overBudget.length >= overTotalCount);
  overBudget.slice(0, overTotalCount).forEach(item => { item.bytes = atMaxBytes; });
  for (const rejected of [
    null, {}, [], [first, ...rest.slice(0, -1)], [first, ...rest, first], [rest[0], ...rest], tooMany,
    withFirst({ sectionId: '5.1' }), withFirst({ sectionId: '5.99' }), withFirst({ activityIndex: -1 }),
    withFirst({ activityIndex: 1.5 }), withFirst({ activityIndex: 2 }), withFirst({ activityIndex: '1' }),
    withFirst({ target: 'activity' }), withFirst({ target: 'picture-0' }), withFirst({ target: 'picture-02' }), withFirst({ target: 'picture-3' }),
    withFirst({ target: 'picture-2\n' }), [first, asset(0, 'picture-1'), ...rest.slice(1)],
    withFirst({ mime: 'image/png' }), withFirst({ bytes: Buffer.alloc(0) }), withFirst({ bytes: new Uint8Array([1]) }),
    withFirst({ bytes: Buffer.alloc(limits.maxBytes + 1) }), withFirst({ imageConcept: 'not asset metadata' }),
  ]) assert.deepEqual(await repo.saveDraft(OWNER, illustratedDraft, rejected), invalid);
  assert.deepEqual(await repo.saveDraft(OWNER, manyMatches, overBudget), invalid);
});

test('published visual lookup binds module, activity and target and returns only binary JPEG or a sanitized status', async () => {
  const repo = store(async (raw, args) => {
    const sql = normalize(raw);
    assert.match(sql, /SELECT v.bytes, v.mime FROM lingualoop_module_visuals v/);
    assert.match(sql, /a.id = v.activity_id/);
    assert.match(sql, /m.id = a.module_id/);
    assert.match(sql, /m.id = \$1 AND a.id = \$2 AND v.target = \$3 AND a.type <> 'retired-look-write' AND m.state = 'published'/);
    assert.match(sql, /a.type NOT IN \('reveal-card', 'look-write'\)/);
    assert.match(sql, /a.type = 'match-pictures-words'/);
    assert.equal(args[0], MODULE);
    assert.equal(args[1], ACTIVITY);
    if (args[2] === 'picture-2') return { rows: [{ bytes: bytes(2), mime: 'image/jpeg' }] };
    if (args[2] === 'picture-1') return { rows: [{ bytes: 'sensitive DB content', mime: 'image/jpeg' }] };
    if (args[2] === 'activity') throw Error('private visual query error');
    return { rows: [] };
  });
  assert.deepEqual(await repo.getPublishedVisual(MODULE, ACTIVITY, 'picture-2'), ok({ bytes: bytes(2), mime: 'image/jpeg' }));
  assert.deepEqual(await repo.getPublishedVisual(MODULE, ACTIVITY, 'picture-1'), unavailable);
  assert.deepEqual(await repo.getPublishedVisual(MODULE, ACTIVITY, 'activity'), unavailable);
  assert.deepEqual(await repo.getPublishedVisual(MODULE, ACTIVITY, 'picture-3'), missing);
  assert.deepEqual(await repo.getPublishedVisual(MODULE, ACTIVITY, 'picture-0'), invalid);
  assert.deepEqual(await repo.getPublishedVisual('invalid-module', ACTIVITY, 'activity'), invalid);
});

test('owned visual lookup scopes previews by teacher without requiring publication', async () => {
  let queries = 0;
  const repo = store(async (raw, args) => {
    queries += 1;
    const sql = normalize(raw);
    assert.match(sql, /SELECT v.bytes, v.mime FROM lingualoop_module_visuals v/);
    assert.match(sql, /m.id = \$1 AND a.id = \$2 AND v.target = \$3 AND a.type <> 'retired-look-write' AND m.teacher_id = \$5/);
    assert.doesNotMatch(sql, /m.state = 'published'/);
    assert.deepEqual(args.slice(0, 4), [MODULE, ACTIVITY, 'activity', null]);
    return { rows: args[4] === OWNER ? [{ bytes: bytes(1), mime: 'image/jpeg' }] : [] };
  });
  assert.deepEqual(await repo.getOwnedVisual(OTHER, MODULE, ACTIVITY, 'activity'), missing);
  assert.deepEqual(await repo.getOwnedVisual(OWNER, MODULE, ACTIVITY, 'activity'), ok({ bytes: bytes(1), mime: 'image/jpeg' }));
  assert.deepEqual(await repo.getOwnedVisual('invalid-teacher', MODULE, ACTIVITY, 'activity'), invalid);
  assert.equal(queries, 2);
});

test('rejected queries and malformed database rows produce only an explicit unavailable result', async () => {
  const repo = store(async () => { throw Error('private diagnostic'); });
  assert.deepEqual(await repo.listPublished(), unavailable);
  assert.deepEqual(await repo.publish(OWNER, MODULE), unavailable);
  assert.deepEqual(await repo.listOwnAttempts(STUDENT, MODULE), unavailable);
  const malformed = store(async () => ({ rows: [{ ...moduleRow('published'), created_at: 'not a timestamp' }] }));
  assert.deepEqual(await malformed.listPublished(), unavailable);
});
