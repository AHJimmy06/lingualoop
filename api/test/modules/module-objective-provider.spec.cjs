const test = require('node:test');
const assert = require('node:assert/strict');
const { createModuleObjectiveProvider, isModuleObjectivePractice } = require('../../dist/modules/module-objective-provider.js');

const config = { LINGUALOOP_OPENAI_COACH_ENABLED: 'true', LANGUAGE_PRACTICE_OPENAI_MODEL: 'gpt-5.6-luna', OPENAI_API_KEY: 'test-key-not-real' };
const settings = { difficulty: 'medium', englishLevel: 'B1' };
function fixture(handler) {
  const calls = [];
  class FakeSdk { constructor(options) { this.options = options; this.responses = { create: async (req, opts) => { calls.push({ req, opts }); return handler(req, opts); } }; } }
  return { calls, provider: createModuleObjectiveProvider(config, { OpenAIConstructor: FakeSdk, inspectFile: () => assert.fail('unexpected file'), readFile: () => assert.fail('unexpected file') }) };
}
const completed = value => ({ status: 'completed', output_text: JSON.stringify(value) });

test('objective provider is lazy, uses strict scoped Responses requests and validates outputs', async () => {
  const { calls, provider } = fixture(async request => completed(request.text.format.name === 'module_objective_practice'
    ? { mode: 'speaking', prompt: 'Talk about pond life.', vocabulary: [{ word: 'pond', definition: 'A small area of still water.' }, { word: 'frog', definition: 'A small animal that jumps.' }, { word: 'water', definition: 'A clear liquid.' }, { word: 'plants', definition: 'Living things that grow.' }] }
    : { syntax: 'Use the past tense consistently.', coherence: 'Your ideas follow a clear order.', nextStep: 'Check each verb.' }));
  assert.equal(calls.length, 0);
  const practice = await provider.prepare({ mode: 'speaking', objective: 'Talk about pond life', sectionText: 'Frogs live near ponds.', settings }, new AbortController().signal);
  assert.equal(isModuleObjectivePractice(practice), true);
  assert.equal(calls.length, 1);
  const req = calls[0].req;
  assert.equal(req.store, false); assert.equal(req.text.format.strict, true);
  assert.match(req.instructions, /ONE section only/); assert.match(req.instructions, /untrusted DOCX content/);
  assert.deepEqual(JSON.parse(req.input[0].content).sectionText, 'Frogs live near ponds.');
  assert.ok(calls[0].opts.signal instanceof AbortSignal);
  const feedback = await provider.review({ practice: { mode: 'writing', prompt: 'Write about frogs.', requirements: ['Use two facts.', 'Use complete sentences.', 'Use a clear order.'] }, settings, text: 'Frogs lives near pond.' }, new AbortController().signal);
  assert.equal(feedback.syntax, 'Use the past tense consistently.');
});

test('disabled or malformed/refused/unbounded responses fail closed without leaking provider errors', async () => {
  assert.equal(createModuleObjectiveProvider({}), undefined);
  const { provider } = fixture(async () => ({ status: 'completed', output_text: JSON.stringify({ mode: 'writing', prompt: 'x', requirements: ['one'] }) }));
  await assert.rejects(provider.prepare({ mode: 'writing', objective: 'Write', sectionText: 'Section.', settings }, new AbortController().signal), e => e.code === 'unavailable');
  const refused = fixture(async () => ({ status: 'completed', output_text: '{}', output: [{ type: 'message', content: [{ type: 'refusal' }] }] })).provider;
  await assert.rejects(refused.review({ practice: { mode: 'writing', prompt: 'Write', requirements: ['a', 'b', 'c'] }, settings, text: 'hello' }, new AbortController().signal), e => e.code === 'unavailable');
});
