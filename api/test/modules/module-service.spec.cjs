'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ModuleService } = require('../../dist/modules/module-service');
const { docx, word, paragraph } = require('./fixtures/module-docx.cjs');
const source = () => docx(word([paragraph('UNIT 5'), paragraph('5.1 Travel abroad'), paragraph('We visited Rome last spring.'), paragraph('5.2 Buy a ticket'), paragraph('Train tickets are sold at the station.')].join('')));
const ok = value => ({ status: 'ok', value });
const summary = { id: 'module-1', title: 'UNIT 5', state: 'draft', createdAt: '', publishedAt: null };
const lesson = { ...summary, state: 'published', sections: [{ id: '5.1', title: 'Travel abroad', activities: [{ id: 'act-1', type: 'look-write', prompt: 'Name a city.', imageConcept: 'A city', acceptedAnswers: ['Rome'] }] }] };
const image = { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mime: 'image/jpeg' };
const images = { generate: async () => image };
const provider = { async generate({ sectionId, slots }) { return { sectionId, activities: slots.map(({ id, type }) => ({ id, type, prompt: 'Name a city.', imageConcept: 'A city', evidence: 'We visited Rome last spring.', sentence: 'We visited ___.', acceptedAnswers: ['Rome'] })) }; } };

test('generates objective-only sections separately and persists derived practice, not source text', async () => {
  const file = docx(word(['UNIT 5', '5.1 Travel', 'Talk about a visit.', 'We visited Rome.',
    '5.2 At the farm', 'Write a paragraph about farm animals.', 'Cows walk across the field.'].map(text => paragraph(text)).join('')));
  const calls = [];
  const saved = [];
  const writing = { mode: 'writing', prompt: 'Describe the farm animals.', requirements: ['Use complete sentences.', 'Connect ideas in order.', 'Use farm vocabulary.'] };
  const speaking = { mode: 'speaking', prompt: 'Ask about the visit.', vocabulary: [{ word: 'visit', definition: 'Go to see a place.' }] };
  const service = new ModuleService({ saveDraft: async (_id, draft, assets) => {
    saved.push({ draft, assets });
    return ok({ ...summary, sections: draft.sections });
  } }, undefined, undefined, undefined, { async prepare(input) {
    calls.push(input);
    return input.mode === 'speaking' ? speaking : writing;
  } });
  const settings = { englishLevel: 'A2', difficulty: 'easy' };
  await assert.rejects(service.generate('teacher-1', file, [
    { sectionId: '5.1', counts: {}, objectiveEnabled: false }, { sectionId: '5.2', counts: {} },
  ], settings), error => error.getStatus() === 400);
  assert.deepEqual(calls, []);
  assert.deepEqual(saved, []);
  const draft = await service.generate('teacher-1', file, [
    { sectionId: '5.1', counts: {}, objectiveEnabled: true }, { sectionId: '5.2', counts: {}, objectiveEnabled: true },
  ], settings);
  assert.deepEqual(calls.map(item => item.mode), ['speaking', 'writing']);
  assert.match(calls[0].sectionText, /Rome/);
  assert.doesNotMatch(calls[0].sectionText, /Cows/);
  assert.match(calls[1].sectionText, /Cows/);
  assert.doesNotMatch(calls[1].sectionText, /Rome/);
  assert.deepEqual(calls[1].settings, settings);
  assert.deepEqual(draft.sections.map(section => section.practice), [speaking, writing]);
  assert.deepEqual(saved[0].assets, []);
  assert.doesNotMatch(JSON.stringify(saved), /We visited Rome|Cows walk/);
});

test('writing feedback only uses the matching published writing practice and never forwards invalid input', async () => {
  const settings = { englishLevel: 'B1', difficulty: 'medium' };
  const writing = { mode: 'writing', prompt: 'Describe the visit.', requirements: ['Connect ideas clearly.'] };
  const feedback = { syntax: 'Use a past-tense verb.', coherence: 'Put the events in order.', nextStep: 'Rewrite the first sentence.' };
  const calls = [];
  const service = new ModuleService({ getPublishedForService: async id => id === 'private' ? { status: 'not-found' } :
    ok({ ...lesson, sections: [{ id: '5.1', objectivePractice: { practice: writing, settings }, activities: [] }, { id: '5.2', activities: [] }] }),
  }, undefined, undefined, undefined, { async review(input) { calls.push(input); return feedback; } });
  await assert.rejects(service.writingFeedback('student-1', 'private', '5.1', { text: 'I travel.' }), error => error.getStatus() === 404);
  await assert.rejects(service.writingFeedback('student-1', 'public', '5.2', { text: 'I travel.' }), error => error.getStatus() === 404);
  await assert.rejects(service.writingFeedback('student-1', 'public', '5.1', { text: ' ' }), error => error.getStatus() === 400);
  assert.deepEqual(await service.writingFeedback('student-1', 'public', '5.1', { text: ' I travel. ' }), feedback);
  assert.deepEqual(calls, [{ practice: writing, settings, text: 'I travel.' }]);
});

test('inspect returns extracted section text, and generated drafts omit raw text and evidence', async () => {
  const saves = [];
  const svc = new ModuleService({ saveDraft: async (owner, draft, assets) => {
    saves.push({ owner, draft, assets });
    return ok({ ...summary, sections: draft.sections.map(section => ({ ...section, activities: section.activities.map(activity => ({ ...activity, id: 'act-1' })) })) });
  } }, provider, images);
  assert.deepEqual(await svc.inspect(source()), { title: 'UNIT 5', sections: [{ id: '5.1', title: 'Travel abroad', text: 'We visited Rome last spring.' }, { id: '5.2', title: 'Buy a ticket', text: 'Train tickets are sold at the station.' }] });
  const plan = [{ sectionId: '5.1', counts: { 'fill-blank': 1 } }, { sectionId: '5.2', counts: {} }];
  const draft = await svc.generate('teacher-1', source(), plan);
  assert.deepEqual(draft.sections.map(({ activities, ...section }) => section), [{ id: '5.1', title: 'Travel abroad', counts: { 'fill-blank': 1 } }, { id: '5.2', title: 'Buy a ticket', counts: {} }]);
  assert.deepEqual(draft.sections[0].activities, [{ id: 'act-1', type: 'fill-blank', prompt: 'Name a city.',
    visual: { url: '/api/language-practice/modules/module-1/activities/act-1/visuals/activity', alt: 'Activity illustration' },
    sentence: 'We visited ___.', answers: ['rome'] }]);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].owner, 'teacher-1');
  assert.equal(saves[0].assets.length, 1);
  assert.equal(saves[0].assets[0].target, 'activity');
  assert.deepEqual(saves[0].draft.sections[0].activities[0], { type: 'fill-blank', prompt: 'Name a city.', imageConcept: 'A city', sentence: 'We visited ___.', acceptedAnswers: ['rome'] });
  for (const rejected of [[], [{ sectionId: '5.9', counts: { 'look-write': 1 } }], [...plan, plan[0]], [{ sectionId: '5.1', counts: { 'look-write': 0 } }]]) {
    await assert.rejects(svc.generate('teacher-1', source(), rejected), error => error.getStatus() === 400);
  }
  assert.equal(saves.length, 1, 'invalid plan did not save');
  const failing = new ModuleService({ saveDraft: async () => { throw new Error('do not save'); } }, { generate: async ({ sectionId }) => ({ sectionId, activities: [] }) }, images);
  await assert.rejects(failing.generate('teacher-1', source(), plan), error => error.getStatus() === 502);
});

test('image failure leaves no draft or partial asset rows', async () => {
  const saves = [];
  const store = { saveDraft: async (...args) => { saves.push(args); } };
  const svc = new ModuleService(store, provider, { generate: async () => { throw Error('provider failed'); } });
  await assert.rejects(svc.generate('teacher-1', source(), [{ sectionId: '5.1', counts: { 'fill-blank': 1 } }]), error => error.getStatus() === 503 && /No draft was saved/.test(error.message));
  assert.equal(saves.length, 0);
});

test('retired look-write remains stored but is hidden from learners and cannot be attempted', async () => {
  const appends = [];
  const lookups = [];
  const svc = new ModuleService({
    getPublishedForService: async id => id === lesson.id ? ok(lesson) : { status: 'not-found' },
    listOwnAttempts: async (...args) => { lookups.push(args); return ok([{ activityId: 'act-1', score: 0 }, { activityId: 'act-1', score: 100 }]); },
    appendAttempt: async (...args) => { appends.push(args); return ok({}); },
  });
  const view = await svc.learnerDetail('student-2', lesson.id);
  assert.deepEqual(view.sections[0].activities, []);
  assert.deepEqual(lookups, [['student-2', lesson.id]]);
  await assert.rejects(svc.attempt('student-2', lesson.id, 'act-1', { answer: 'Rome' }), error => error.getStatus() === 404);
  await assert.rejects(svc.hint('student-2', lesson.id, 'act-1'), error => error.getStatus() === 404);
  assert.deepEqual(appends, []);
});

test('learner detail only uses own attempts and attempts are graded and stored with verified identity', async () => {
  const appends = [];
  const lookups = [];
  const activeLesson = { ...lesson, sections: [{ id: '5.1', title: 'Travel', activities: [{ id: 'act-2', type: 'fill-blank', prompt: 'Complete the sentence.', imageConcept: 'Travel ticket', sentence: 'Buy a ___ at the station.', acceptedAnswers: ['ticket'] }] }] };
  const svc = new ModuleService({
    getPublishedForService: async id => id === lesson.id ? ok(activeLesson) : { status: 'not-found' },
    listOwnAttempts: async (...args) => { lookups.push(args); return ok([{ activityId: 'act-2', score: 0 }, { activityId: 'act-2', score: 100 }]); },
    appendAttempt: async (...args) => { appends.push(args); return ok({}); },
  });
  const view = await svc.learnerDetail('student-2', lesson.id);
  const [activity] = view.sections[0].activities;
  assert.deepEqual(activity.progress, { completed: true, attempts: 2, firstScore: 0, bestScore: 100 });
  assert.equal(Object.hasOwn(activity, 'acceptedAnswers'), false);
  assert.deepEqual(lookups, [['student-2', lesson.id]]);
  assert.deepEqual(await svc.attempt('student-2', lesson.id, 'act-2', { text: 'TICKET' }), { score: 100, feedback: 'Well done!' });
  await assert.rejects(svc.attempt('student-2', lesson.id, 'act-2', { score: 100 }), error => error.getStatus() === 400);
  await assert.rejects(svc.attempt('student-2', lesson.id, 'other-act', { text: 'Rome' }), error => error.getStatus() === 404);
  assert.deepEqual(appends, [['student-2', lesson.id, 'act-2', 100]]);
});

test('saving a draft prompt preserves the current correct choice and keeps grading keys teacher-only', async () => {
  const activity = { id: 'act-1', type: 'read-choose', prompt: 'Pick a city.', imageConcept: 'A city', passage: 'We visited Rome.', options: ['Paris', 'Rome'], correctIndex: 1 };
  const details = { ...summary, sections: [{ id: '5.1', title: 'Travel', activities: [activity] }] };
  const calls = [];
  const svc = new ModuleService({
    editDraftActivity: async (...args) => { calls.push(args); return ok(details); },
    getPublishedForService: async () => ok({ ...details, state: 'published' }),
    listOwnAttempts: async () => ok([]),
  });
  const saved = await svc.editDraft('teacher-1', summary.id, { activityId: activity.id, prompt: activity.prompt });
  const teacher = saved.sections[0].activities[0];
  assert.deepEqual(teacher.answers, ['Paris', 'Rome']);
  assert.equal(teacher.correctIndex, 1);
  assert.deepEqual(calls, [['teacher-1', summary.id, activity.id, activity.prompt, undefined, undefined, 'activity', undefined, undefined]]);
  const learner = (await svc.learnerDetail('student-1', summary.id)).sections[0].activities[0];
  assert.equal(Object.hasOwn(learner, 'correctIndex'), false);
  assert.equal(Object.hasOwn(learner, 'answers'), false);
});

test('draft learner content edits are forwarded to the owner-only store seam', async () => {
  const details = { ...summary, sections: [] };
  const calls = [];
  const svc = new ModuleService({ editDraftActivity: async (...args) => { calls.push(args); return ok(details); } });
  await svc.editDraft('teacher-1', summary.id, { activityId: 'act-1', prompt: 'Complete it.', content: { sentence: 'We ___ home.' } });
  assert.deepEqual(calls[0].slice(-1), [{ sentence: 'We ___ home.' }]);
  await assert.rejects(svc.editDraft('teacher-1', summary.id, { activityId: 'act-1', prompt: 'Bad', content: { unexpected: 'x' } }), error => error.getStatus() === 400);
});

test('generation uses reviewed source only for the section that was corrected and never stores it', async () => {
  const corrected = 'We visited Lisbon last spring.';
  const calls = [];
  const svc = new ModuleService({ saveDraft: async (_, draft) => {
    assert.doesNotMatch(JSON.stringify(draft), /We visited Lisbon last spring/);
    return ok({ ...summary, sections: draft.sections });
  } }, { async generate(input) {
    calls.push(input.sourceText);
    return { sectionId: input.sectionId, activities: input.slots.map(({ id, type }) => ({ id, type,
      prompt: 'Name a city.', imageConcept: 'A city', evidence: corrected, sentence: 'We visited ___.', acceptedAnswers: ['Lisbon'],
    })) };
  } }, images);
  const valid = { sectionId: '5.1', counts: { 'fill-blank': 1 }, sourceText: corrected };
  for (const sourceText of ['', 'x'.repeat(12_001)]) {
    await assert.rejects(svc.generate('teacher-1', source(), [{ ...valid, sourceText }]), error => error.getStatus() === 400);
  }
  assert.deepEqual(calls, []);
  await svc.generate('teacher-1', source(), [valid]);
  assert.deepEqual(calls, [corrected]);
});

test('matching hint associates correct words with published picture IDs without recording an attempt', async () => {
  const activity = { id: 'match-1', type: 'match-pictures-words', prompt: 'Match each picture.', imageConcept: 'Street and park', pairs: [
    { word: 'street', imageConcept: 'City street' }, { word: 'park', imageConcept: 'Public park' },
  ] };
  const details = { ...summary, state: 'published', sections: [{ id: '5.1', title: 'Travel', activities: [activity] }] };
  const svc = new ModuleService({
    getPublishedForService: async id => id === details.id ? ok(details) : { status: 'not-found' },
    listOwnAttempts: async () => ok([]),
    appendAttempt: async () => assert.fail('showing a hint is not an attempt'),
  });
  const learner = (await svc.learnerDetail('student-1', details.id)).sections[0].activities[0];
  assert.equal(Object.hasOwn(learner, 'matchingWords'), false);
  assert.deepEqual(await svc.hint('student-1', details.id, activity.id), {
    answer: 'picture-1: street; picture-2: park', matchingWords: { 'picture-1': 'street', 'picture-2': 'park' },
  });
  await assert.rejects(svc.hint('student-1', 'unpublished', activity.id), err => err.getStatus() === 404);
});

test('sentence hints return a correct order for the same shuffled IDs, including repeated words', async () => {
  const tokens = ['We', 'had', 'had', 'enough.'];
  const activity = { id: 'sentence', type: 'build-sentence', prompt: 'Put these words in order.', imageConcept: 'People talking', tokens };
  const details = { ...summary, state: 'published', sections: [{ id: '5.1', title: 'Travel', activities: [activity] }] };
  const svc = new ModuleService({
    getPublishedForService: async () => ok(details),
    listOwnAttempts: async () => ok([]),
    appendAttempt: async () => assert.fail('showing a hint is not an attempt'),
  });
  const learner = (await svc.learnerDetail('student-1', details.id)).sections[0].activities[0];
  const solution = await svc.hint('student-1', details.id, activity.id);
  assert.equal(Object.hasOwn(learner, 'orderedTokenIds'), false);
  assert.equal(new Set(solution.orderedTokenIds).size, tokens.length);
  const textById = new Map(learner.tokens.map(token => [token.id, token.text]));
  assert.deepEqual(solution.orderedTokenIds.map(id => textById.get(id)), tokens);
});
