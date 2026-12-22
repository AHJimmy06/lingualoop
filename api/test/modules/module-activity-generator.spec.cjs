const test = require('node:test');
const assert = require('node:assert/strict');
const {
  generateModuleActivities, ModuleActivityGenerationError,
} = require('../../dist/modules/module-activity-generator.js');
const {
  MODULE_ACTIVITY_TYPES, MODULE_ACTIVITY_LIMITS, normalizeModuleActivityAnswer,
} = require('../../dist/modules/module-activity-contract.js');

const source = { id: '5.1', title: 'At the pond', text: 'A frog lives at the pond. Ducks swim by the reeds.' };
const other = { id: '5.2', title: 'At the farm', text: 'A horse lives at the farm.' };
const request = (counts, section = source) => ({ source: { ...section }, counts });
const evidence = 'A frog lives at the pond.';
const common = { evidence, imageConcept: 'Green frog beside a pond', prompt: 'Think about the pond.' };
const samples = {
  'match-pictures-words': { pairs: [
    { word: 'frog', imageConcept: 'Green frog beside a pond' },
    { word: 'duck', imageConcept: 'Brown duck among reeds' },
  ] },
  'build-sentence': { tokens: ['A', 'frog', 'lives', 'at', 'the', 'pond.'] },
  'fill-blank': { sentence: 'A ___ lives at the pond.', acceptedAnswers: ['Frog'] },
  'read-choose': { passage: evidence, options: ['At the pond', 'At the farm'], correctIndex: 0 },
  'listen-decide': { readAloud: evidence, statement: 'A frog lives at the farm.', correctAnswer: false },
  'reveal-card': { answer: 'A frog lives at the pond.' },
  'look-write': { acceptedAnswers: ['  A FROG   lives at the pond! ', 'The frog is by the pond.'] },
};

const horse = { evidence: other.text, imageConcept: 'Brown horse beside a barn', prompt: 'Where does the horse live?', answer: 'At the farm.' };
function reply({ sectionId, sourceText, slots }) {
  return { sectionId, activities: slots.map(slot => ({
    ...common, ...samples[slot.type], ...(sourceText === other.text ? horse : {}), ...slot,
  })) };
}
function rejection(code, message) {
  return (error) => {
    assert.ok(error instanceof ModuleActivityGenerationError);
    assert.equal(error.code, code);
    assert.equal(error.message, message);
    assert.equal(error.cause, undefined);
    return true;
  };
}
const badInput = rejection('invalid-input', 'The module activity request is invalid.');
const badOutput = rejection('invalid-output', 'The module activity provider returned invalid activities.');
const unavailable = rejection('unavailable', 'Module activity generation is unavailable.');

test('produces exact independent activity counts and stable IDs, with grounded source and image descriptions', async () => {
  const counts = Object.fromEntries(MODULE_ACTIVITY_TYPES.map(type => [type, type === 'fill-blank' ? 2 : 1]));
  const input = [request(counts), request({ 'reveal-card': 2 }, other)];
  const original = structuredClone(input);
  const calls = [];
  const result = await generateModuleActivities(input, { async generate(item) {
    calls.push(item);
    const generated = reply(item);
    return { ...generated, activities: generated.activities.reverse() };
  } });
  assert.deepEqual(input, original);
  assert.deepEqual(calls.map(item => [item.sectionId, item.sourceText]), [[source.id, source.text], [other.id, other.text]]);
  assert.deepEqual(result.map(section => section.sectionId), [source.id, other.id]);
  assert.deepEqual(result[0].activities.map(row => row.type), [
    ...MODULE_ACTIVITY_TYPES.slice(0, 3), 'fill-blank', ...MODULE_ACTIVITY_TYPES.slice(3),
  ]);
  assert.deepEqual(result.map(section => section.activities.map(row => row.id)), calls.map(item => item.slots.map(slot => slot.id)));
  assert.equal(new Set(result.flatMap(section => section.activities.map(row => row.id))).size, 10);
  assert.deepEqual(result[0].activities[0].pairs.map(pair => pair.imageConcept), samples['match-pictures-words'].pairs.map(pair => pair.imageConcept));
  assert.ok(result[0].activities.every(row => row.imageConcept === common.imageConcept));
  assert.ok(result[1].activities.every(row => row.imageConcept === horse.imageConcept && row.answer === horse.answer));
  assert.equal(result[0].activities.find(row => row.type === 'listen-decide').correctAnswer, false);
  assert.equal(result[0].activities.find(row => row.type === 'listen-decide').readAloud, evidence);
  assert.deepEqual(result[0].activities.at(-1).acceptedAnswers, ['a frog lives at the pond', 'the frog is by the pond']);
  assert.equal(normalizeModuleActivityAnswer('  A FROG   lives at the pond! '), 'a frog lives at the pond');
});

test('does not call the provider for empty or zero sections; mixed batches never send the zero source', async () => {
  const calls = [];
  const provider = { async generate(item) { calls.push(item); return reply(item); } };
  assert.deepEqual(await generateModuleActivities([], provider), []);
  assert.deepEqual(await generateModuleActivities([request({ 'fill-blank': 0 })]), []);
  assert.deepEqual(await generateModuleActivities([request({})], provider), []);
  const result = await generateModuleActivities([
    request({ 'read-choose': 0 }), request({ 'reveal-card': 1, 'fill-blank': 0 }, other),
  ], provider);
  assert.deepEqual(result.map(section => section.sectionId), [other.id]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sourceText, other.text);
  assert.deepEqual(calls[0].slots.map(slot => slot.type), ['reveal-card']);
});

test('validates all inputs and bounds before calling any provider', async () => {
  const calls = [];
  const provider = { async generate(item) { calls.push(item); return reply(item); } };
  const l = MODULE_ACTIVITY_LIMITS;
  for (const input of [
    [request({ 'reveal-card': 1 }), request({ bogus: 0 }, other)],
    [request({ 'reveal-card': 1 }), request({}, source)],
    [request({ 'fill-blank': -1 })], [request({ 'fill-blank': 1.5 })], [request({ 'fill-blank': '1' })],
    [request({ 'fill-blank': Infinity })], [request({ 'fill-blank': l.perType + 1 })],
    [request({ 'fill-blank': 5, 'build-sentence': 5, 'read-choose': 5 })],
    [request({}, { ...source, title: '   ' })], [request({}, { ...source, id: '5.1:other' })],
    [request({}, { ...source, text: 'a'.repeat(l.sourceChars + 1) })],
    Array.from({ length: l.sections + 1 }, (_, i) => request({}, { ...source, id: String(i) })),
    Array.from({ length: 6 }, (_, i) => request({}, { ...source, id: String(i), text: 'a'.repeat(l.sourceChars) })),
    Array.from({ length: 5 }, (_, i) => request({ 'fill-blank': 5, 'read-choose': 5 }, { ...source, id: String(i) })),
  ]) await assert.rejects(generateModuleActivities(input, provider), badInput);
  assert.deepEqual(calls, []);
});

test('rejects missing, extra, duplicate, wrong-type and cross-section IDs without returning or changing partial data', async () => {
  for (const edit of [
    value => { value.activities.pop(); },
    value => { value.activities.push({ ...value.activities[0], id: '5.2:reveal-card:3' }); },
    value => { value.activities[1].id = value.activities[0].id; },
    value => { value.activities[0].type = 'look-write'; },
    value => { value.activities[0].id = '5.1:reveal-card:1'; },
    value => { value.sectionId = '5.1'; },
  ]) {
    const input = [request({ 'reveal-card': 1 }), request({ 'reveal-card': 2 }, other)];
    const original = structuredClone(input);
    const calls = [];
    await assert.rejects(generateModuleActivities(input, { async generate(item) {
      calls.push(item.sectionId);
      const result = reply(item);
      if (item.sectionId === other.id) edit(result);
      return result;
    } }), badOutput);
    assert.deepEqual(calls, [source.id, other.id]);
    assert.deepEqual(input, original);
  }
});

test('rejects ungrounded, malformed, non-plain or unusable activity data across all types', async () => {
  for (const [type, patch] of [
    ['reveal-card', { evidence: other.text }],
    ['reveal-card', { answer: ' ' }],
    ['reveal-card', { answer: '???' }],
    ['reveal-card', { prompt: '...' }],
    ['reveal-card', { imageConcept: 'https://example.test/frog.png' }],
    ['reveal-card', { prompt: '<b>A frog</b>' }],
    ['reveal-card', { prompt: '**A frog**' }],
    ['reveal-card', { answer: 'Look at example.test/frog.png' }],
    ['reveal-card', { imageConcept: 'a'.repeat(181) }],
    ['reveal-card', { url: 'https://example.test/' }],
    ['match-pictures-words', { pairs: [samples['match-pictures-words'].pairs[0]] }],
    ['match-pictures-words', { pairs: [{ word: 'frog', imageConcept: '' }, samples['match-pictures-words'].pairs[1]] }],
    ['match-pictures-words', { pairs: [{ word: 'frog', imageConcept: common.imageConcept }, { word: 'FROG', imageConcept: 'Yellow frog under a leaf' }] }],
    ['build-sentence', { tokens: ['Not a token', 'frog'] }],
    ['fill-blank', { sentence: 'A ___ lives at the ___.' }],
    ['read-choose', { correctIndex: 2 }],
    ['read-choose', { options: ['Pond', 'pond!'] }],
    ['listen-decide', { correctAnswer: 'false' }],
    ['listen-decide', { readAloud: '' }],
    ['listen-decide', { readAloud: '...' }],
    ['look-write', { acceptedAnswers: ['!'] }],
  ]) {
    await assert.rejects(generateModuleActivities([request({ [type]: 1 })], { async generate(item) {
      const generated = reply(item);
      Object.assign(generated.activities[0], patch);
      return generated;
    } }), badOutput, type);
  }
});

test('rejects reveal prompts that explicitly disclose the answer before reveal', async () => {
  const input = [request({ 'reveal-card': 1 })];
  const original = structuredClone(input);
  for (const prompt of [
    'Where does the frog live? Answer: At the pond.',
    'Where does the frog live? ANSWER :  AT   THE POND! Use a full sentence.',
    'Where does the frog live? The correct answer is At the pond.',
    'At the pond!',
  ]) {
    let calls = 0;
    await assert.rejects(generateModuleActivities(input, { async generate(item) {
      calls++;
      const generated = reply(item);
      Object.assign(generated.activities[0], { prompt, answer: 'At the pond.' });
      return generated;
    } }), badOutput, prompt);
    assert.equal(calls, 1);
    assert.deepEqual(input, original);
  }
});

test('preserves legitimate reveal prompts with short answer substrings or answer instructions', async () => {
  for (const prompt of [
    'What preposition can replace by in The frog lives by the pond?',
    'Answer: at least one word. Which preposition fits the blank?',
    'Answer the question: Which preposition follows lives?',
  ]) {
    const [section] = await generateModuleActivities([request({ 'reveal-card': 1 })], { async generate(item) {
      const generated = reply(item);
      Object.assign(generated.activities[0], { prompt, answer: 'at' });
      return generated;
    } });
    assert.equal(section.sectionId, source.id);
    assert.equal(section.activities.length, 1);
    assert.equal(section.activities[0].id, '5.1:reveal-card:1');
    assert.equal(section.activities[0].prompt, prompt);
    assert.equal(section.activities[0].answer, 'at');
  }
});

test('missing configuration and provider failures expose no original error or sensitive source', async () => {
  const input = [request({ 'reveal-card': 1 })];
  await assert.rejects(generateModuleActivities(input), unavailable);
  await assert.rejects(generateModuleActivities(input, { async generate() {
    throw new Error('test-key-not-a-real-credential');
  } }), unavailable);
});
