const test = require('node:test');
const assert = require('node:assert/strict');
const { PracticeCatalogueStore } = require('../../dist/language-practice/practice-catalogue.js');
const { LanguagePracticeSessionStore } = require('../../dist/language-practice/language-practice-session-store.js');
const { buildCoachPromptMessages } = require('../../dist/language-practice/coach-prompt.js');

const id = '98765432-abcd-4321-8123-0123456789ab';
const question = 'Hello! What seems to be wrong with the item you bought?';
const now = '2026-01-01T00:00:00.000Z';
const title = 'Returning a faulty product';
const goals = [{ requirement: 'Describe the defect' }, { requirement: 'Ask for an exchange' }];
const activity = { mode: 'conversation', aiRole: 'Shop assistant', location: 'Returns desk' };
const setup = { level: 'B2', difficulty: 'hard', durationMinutes: 5 };

test('catalogue prepares one opening for a created Conversation only; failures still save the practice', async () => {
  const generated = [];
  const inserted = [];
  const catalogue = new PracticeCatalogueStore({ query: async (_sql, values) => {
    inserted.push(values[9]);
    return { rows: [{ id, teacher_id: id, teacher_name: 'Example Teacher', created_at: now, title: values[1],
      topic: values[2], level: values[3], duration_minutes: values[4], parameters: JSON.parse(values[5]),
      difficulty: values[7], activity: JSON.parse(values[8]), conversation_opener: values[9] }] };
  } }, async (context) => {
    generated.push(context);
    if (generated.length > 1) throw new Error('unavailable');
    return question;
  });
  const first = await catalogue.create(id, { title, setup, parameters: goals, activity });
  assert.equal(first.openingQuestion, question);
  assert.deepEqual(generated, [{ title, theme: title, topic: 'everyday-conversation', level: 'B2', difficulty: 'hard',
    role: 'Shop assistant', location: 'Returns desk', requirements: goals.map((goal) => goal.requirement) }]);
  const single = await catalogue.create(id, { title, setup, parameters: goals, activity: { mode: 'single-response', aiRole: '', location: '' } });
  assert.equal(Object.hasOwn(single, 'openingQuestion'), false);
  assert.equal(generated.length, 1);
  const withoutProvider = await catalogue.create(id, { title, setup, parameters: goals, activity });
  assert.equal(Object.hasOwn(withoutProvider, 'openingQuestion'), false);
  assert.deepEqual(inserted, [question, null, null]);
});

test('the same prepared question comes back from the session snapshot and remains assistant-only in the prompt', async () => {
  const sessionRow = { id, ...setup, topic: 'everyday-conversation', status: 'ACTIVE', startedAt: now, expiresAt: now,
    remainingMs: 300_000, activity, conversationTheme: title, parameters: [], openingQuestion: question };
  const sessions = new LanguagePracticeSessionStore({ query: async (sql) => ({ rows: sql.includes('SELECT level, topic') ? [{
    ...sessionRow, activity_snapshot: activity, conversation_theme_snapshot: title, parameters_snapshot: [], conversation_opener: question,
  }] : [sessionRow] }) });
  assert.equal((await sessions.createCustomSession(id, id)).openingQuestion, question);
  assert.equal((await sessions.getSession(id, id)).openingQuestion, question);
  const snapshot = await sessions.getOwnedSnapshot(id, id);
  assert.equal(snapshot.openingQuestion, question);
  const [, user] = buildCoachPromptMessages({
    context: { targetLanguage: { code: 'en', label: 'English' }, topic: { code: 'everyday-conversation', label: title }, source: 'practice-catalog' },
    ...snapshot, transcript: 'The screen is cracked.', history: [],
  });
  const payload = JSON.parse(user.content.split('\n')[1]);
  assert.deepEqual(payload.tutorOpening, { role: 'assistant', question });
  assert.equal(payload.learnerTranscript, 'The screen is cracked.');
  assert.deepEqual(payload.conversationHistory, []);
});

test('existing catalogue and session responses omit the field unless the reading client opts in', async () => {
  const { PracticeCatalogueController } = require('../../dist/language-practice/practice-catalogue.controller.js');
  const { LanguagePracticeSessionController } = require('../../dist/language-practice/language-practice-session.controller.js');
  const row = { id, openingQuestion: question };
  const req = { verifiedIdentity: { ownerId: id, role: 'student' } };
  const catalogue = new PracticeCatalogueController({ list: async () => [row], detail: async () => row }, {});
  const sessions = new LanguagePracticeSessionController({ getSession: async () => row, createCustomSession: async () => row },
    { listCompletedTurns: async () => [] }, {});
  assert.deepEqual(await catalogue.list(req), { practices: [{ id }] });
  assert.deepEqual(await catalogue.detail(id, req), { id });
  assert.deepEqual(await sessions.createSession({ practiceId: id }, req), { id, turns: [] });
  assert.deepEqual(await sessions.getSession(id, req), { id, turns: [] });
  assert.deepEqual(await catalogue.list(req, '1'), { practices: [row] });
  assert.deepEqual(await catalogue.detail(id, req, '1'), row);
  assert.deepEqual(await sessions.getSession(id, req, '1'), { ...row, turns: [] });
});
