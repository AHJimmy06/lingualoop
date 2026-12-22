'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { learnerModuleActivity, gradeModuleActivity } = require('../../dist/modules/module-learner');

const base = { id: 'activity-1', prompt: 'Read the activity.', evidence: 'Private evidence', imageConcept: 'Private image prompt' };
const of = (type, data) => ({ ...base, type, ...data });
const image = { url: '/api/language-practice/modules/example/image', alt: 'Activity illustration' };

test('learner views expose prompts and visuals, never validation evidence or answer keys', () => {
  const activities = [
    of('match-pictures-words', { pairs: [{ word: 'dog', imageConcept: 'Dog' }, { word: 'cat', imageConcept: 'Cat' }] }),
    of('build-sentence', { tokens: ['I', 'had', 'had', 'enough.'] }),
    of('fill-blank', { sentence: 'I have ___ here.', acceptedAnswers: ['been'] }),
    of('read-choose', { passage: 'A passage.', options: ['One', 'Two'], correctIndex: 1 }),
    of('listen-decide', { readAloud: 'A message.', statement: 'It is raining.', correctAnswer: false }),
    of('reveal-card', { prompt: 'The phrase to reveal is hidden in this generated prompt.', answer: 'hidden in this generated prompt' }),
    of('look-write', { acceptedAnswers: ['a bicycle'] }),
  ];
  for (const activity of activities) {
    const view = learnerModuleActivity(activity, () => image);
    assert.deepEqual(view.visual, image);
    assert.equal(view.prompt, activity.type === 'reveal-card' ? 'Look at the picture, then reveal the phrase.' : base.prompt);
    for (const key of ['evidence', 'imageConcept', 'pairs', 'acceptedAnswers', 'correctIndex', 'correctAnswer', 'answer']) {
      assert.equal(Object.hasOwn(view, key), false, `${activity.type}: ${key}`);
    }
  }
  const matching = learnerModuleActivity(activities[0], () => image);
  assert.deepEqual(matching.pictures, [{ id: 'picture-1', visual: image }, { id: 'picture-2', visual: image }]);
  assert.deepEqual(matching.words, ['cat', 'dog']);
  assert.deepEqual(learnerModuleActivity(activities.at(-1)).keywords, ['bicycle']);
  const sentence = learnerModuleActivity(activities[1]);
  assert.equal(new Set(sentence.tokens.map(t => t.id)).size, 4);
  assert.notDeepEqual(sentence.tokens.map(t => t.text), activities[1].tokens);
});

test('grading is server-side and incomplete or invalid shapes do not produce a grade', () => {
  const match = of('match-pictures-words', { pairs: [{ word: 'dog' }, { word: 'cat' }] });
  const sentence = of('build-sentence', { tokens: ['I', 'had', 'had', 'enough.'] });
  const fill = of('fill-blank', { sentence: 'I have ___ here.', acceptedAnswers: ['been'] });
  const choose = of('read-choose', { passage: 'A passage.', options: ['One', 'Two'], correctIndex: 1 });
  const listen = of('listen-decide', { readAloud: 'A message.', statement: 'It is raining.', correctAnswer: false });
  const reveal = of('reveal-card', { answer: 'Ask for directions.' });
  const write = of('look-write', { acceptedAnswers: ['a bicycle'] });
  assert.equal(gradeModuleActivity(match, { matches: { 'picture-1': 'dog', 'picture-2': 'cat' } }).score, 100);
  assert.deepEqual(gradeModuleActivity(match, { matches: { 'picture-1': 'dog', 'picture-2': 'cat' } }).matchResults, { 'picture-1': true, 'picture-2': true });
  assert.equal(gradeModuleActivity(match, { matches: { 'picture-1': 'cat', 'picture-2': 'dog' } }).score, 0);
  const tokens = learnerModuleActivity(sentence).tokens;
  const ids = text => tokens.filter(x => x.text === text).map(x => x.id);
  assert.equal(gradeModuleActivity(sentence, { order: [...ids('I'), ...ids('had').reverse(), ...ids('enough.')] }).score, 100);
  assert.equal(gradeModuleActivity(fill, { text: ' Been. ' }).score, 100);
  assert.equal(gradeModuleActivity(choose, { selected: 0 }).score, 0);
  assert.equal(gradeModuleActivity(listen, { value: false }).score, 100);
  assert.throws(() => gradeModuleActivity(reveal, { reveal: true }));
  assert.equal(gradeModuleActivity(write, { text: ' A   bicycle! ' }).score, 100);
  for (const [activity, input] of [
    [match, { matches: { 'picture-1': 'dog' } }], [match, { matches: { 'picture-1': 'dog', 'picture-2': 'dog' } }],
    [sentence, { order: Array(4).fill(tokens[0].id) }], [fill, { text: '   ' }], [choose, { selected: 99 }],
    [listen, { value: 'false' }], [write, { text: 'a bicycle', score: 100 }], [reveal, { reveal: false }],
  ]) assert.throws(() => gradeModuleActivity(activity, input), /^TypeError: Invalid activity response\.$/);
});

test('look-write keywords do not disclose a complete accepted answer before the explicit hint', () => {
  const sentence = learnerModuleActivity(of('look-write', { acceptedAnswers: ['Birds fly.'] }));
  assert.deepEqual(sentence.keywords, ['birds']);
  const word = learnerModuleActivity(of('look-write', { prompt: 'Name the season.', acceptedAnswers: ['Spring.'] }));
  assert.deepEqual(word.keywords, ['name', 'season']);
});
