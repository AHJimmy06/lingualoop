const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { createModuleImageProvider } = require('../../dist/modules/module-image-provider.js');
const { generateModuleIllustrations } = require('../../dist/modules/module-illustrations.js');

const concept = 'Green frog beside a pond';
const config = { LINGUALOOP_MODULE_IMAGES_ENABLED: 'true', OPENAI_API_KEY: 'synthetic-key' };
const noFile = () => assert.fail('must not read configuration files');
const pixel = () => sharp({ create: { width: 12, height: 8, channels: 3, background: '#448833' } });
const look = (id, imageConcept = concept) => ({
  id, type: 'look-write', imageConcept, prompt: 'What can you see?', evidence: 'private source',
  acceptedAnswers: ['private answer'],
});
const match = { ...look('5.1:match-pictures-words:1'), type: 'match-pictures-words', pairs: [
  { word: 'private answer A', imageConcept: concept },
  { word: 'private answer B', imageConcept: 'A white swan' },
] };
delete match.acceptedAnswers;
function fixture(handler, env = config, options = {}) {
  const observed = { calls: [], clients: [] };
  class FakeSdk {
    constructor(clientOptions) {
      observed.clients.push(clientOptions);
      this.images = { generate(request, opts) {
        observed.calls.push({ request, opts });
        return handler(request, opts);
      } };
    }
  }
  const provider = createModuleImageProvider(env, { OpenAIConstructor: FakeSdk, readFile: noFile, inspectFile: noFile, ...options });
  return { provider, observed };
}
const active = () => new AbortController().signal;
const messages = {
  'invalid-plan': 'The module illustration plan is invalid.',
  limit: 'The module illustration plan exceeds the image limit.',
  unavailable: 'Module illustration generation is unavailable.',
};
const failure = (code = 'unavailable') => error => {
  assert.equal(error.code, code);
  assert.equal(error.message, messages[code]);
  assert.equal(error.cause, undefined);
  return true;
};

test('image feature is independent, explicitly opt-in, and leaves the SDK inert until generation', async () => {
  const { provider: disabled, observed: disabledObserved } = fixture(noFile, { ...config, LINGUALOOP_MODULE_IMAGES_ENABLED: 'TRUE' });
  assert.equal(disabled, undefined);
  assert.equal(fixture(noFile, { LINGUALOOP_MODULE_IMAGES_ENABLED: 'true' }).provider, undefined);
  assert.deepEqual(disabledObserved, { calls: [], clients: [] });
  await assert.rejects(generateModuleIllustrations([match], disabled), failure());
  const png = await pixel().png().toBuffer();
  const { provider, observed } = fixture(async () => ({ data: [{ b64_json: png.toString('base64') }] }));
  assert.deepEqual(await generateModuleIllustrations([], provider), []);
  assert.deepEqual(observed, { calls: [], clients: [] });
  const [result] = await generateModuleIllustrations([match], provider);
  assert.deepEqual(Object.keys(result).sort(), ['bytes', 'mime', 'slotId', 'target']);
  assert.equal(result.mime, 'image/jpeg');
  assert.equal((await sharp(result.bytes).metadata()).format, 'jpeg');
  assert.notDeepEqual(result.bytes, png);
  assert.equal(observed.calls.length, 2);
  assert.deepEqual(observed.clients.map(({ apiKey, maxRetries, logLevel, baseURL, fetchOptions }) => ({
    apiKey, maxRetries, logLevel, baseURL, redirect: fetchOptions?.redirect,
  })), [{ apiKey: config.OPENAI_API_KEY, maxRetries: 0, logLevel: 'off', baseURL: 'https://api.openai.com/v1', redirect: 'error' }]);
  const { request, opts } = observed.calls[0];
  assert.deepEqual({ ...request, prompt: undefined }, {
    model: 'gpt-image-2.6-flare', n: 1, size: '1024x1024', quality: 'medium', output_format: 'jpeg', output_compression: 75, prompt: undefined,
  });
  assert.match(request.prompt, /no text/i);
  assert.match(request.prompt, /never a collage/i);
  assert.match(request.prompt, /Green frog beside a pond/);
  assert.doesNotMatch(request.prompt, /private|synthetic-key/);
  assert.ok(opts.signal instanceof AbortSignal);
  assert.ok(opts.timeout > 0 && opts.timeout <= 45_000);
});

test('only known GPT Image model overrides are permitted', async () => {
  const env = { ...config, LINGUALOOP_MODULE_IMAGES_MODEL: 'gpt-image-2.6-sunburst' };
  const bytes = await pixel().jpeg().toBuffer();
  const { provider, observed } = fixture(async () => ({ data: [{ b64_json: bytes.toString('base64') }] }), env);
  await provider.generate(concept, active());
  assert.equal(observed.calls[0].request.model, 'gpt-image-2.6-sunburst');
  for (const retired of ['dall-e-3', 'gpt-image-1', 'gpt-image-1.5', 'gpt-image-1-mini']) {
    const invalid = fixture(noFile, { ...env, LINGUALOOP_MODULE_IMAGES_MODEL: retired });
    assert.equal(invalid.provider, undefined);
    assert.deepEqual(invalid.observed, { calls: [], clients: [] });
  }
});

test('invalid, URL-like and oversized concepts and cancelled inputs never construct a client', async () => {
  const { provider, observed } = fixture(noFile);
  for (const value of ['', '   ', 'frog', 'https://example.test/frog', 'frog.example.test', 'green frog\nnext line', 'a '.repeat(91), '<green frog>']) {
    await assert.rejects(provider.generate(value, active()), failure('invalid-plan'));
  }
  await assert.rejects(provider.generate(concept, AbortSignal.abort()), failure());
  assert.deepEqual(observed, { clients: [], calls: [] });
});

test('URL payloads, noncanonical or oversized base64, multiple images and invalid images fail closed', async () => {
  const png = await pixel().png().toBuffer();
  const b64_json = png.toString('base64');
  for (const data of [[], [{ url: 'https://example.test/answer' }], [{ b64_json, url: 'https://example.test/answer' }],
    [{ b64_json }, { b64_json }], [{ b64_json: `${b64_json}\n` }], [{ b64_json: 'YQ' }],
    [{ b64_json: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') }],
    [{ b64_json: Buffer.concat([png, Buffer.from('trailing data')]).toString('base64') }],
  ]) {
    const { provider, observed } = fixture(async () => ({ data }));
    await assert.rejects(provider.generate(concept, active()), failure());
    assert.equal(observed.calls.length, 1);
  }
  const rejected = fixture(async () => { throw new Error('private provider response'); });
  await assert.rejects(rejected.provider.generate(concept, active()), failure());
  assert.equal(rejected.observed.calls.length, 1);
});

test('provider deadline rejects clients that ignore abort', async () => {
  const { provider, observed } = fixture(() => new Promise(() => {}), config, { timeoutMs: 15 });
  await assert.rejects(provider.generate(concept, active()), failure());
  assert.equal(observed.calls.length, 1);
  assert.equal(observed.calls[0].opts.signal.aborted, true);
});

test('executor maps every target in input order with exact per-run dedupe and at most two requests in flight', async () => {
  const bytes = await pixel().jpeg().toBuffer();
  const pending = new Map();
  const calls = [];
  const provider = { generate(value) {
    calls.push(value);
    return new Promise(resolve => pending.set(value, () => {
      pending.delete(value);
      resolve({ bytes, mime: 'image/jpeg' });
    }));
  } };
  const second = look('5.1:look-write:1');
  const run = generateModuleIllustrations([match, second], provider);
  await new Promise(setImmediate);
  assert.deepEqual(calls, [concept, 'A white swan']);
  pending.get(concept)();
  await new Promise(setImmediate);
  assert.deepEqual(calls, [concept, 'A white swan']);
  pending.get('A white swan')();
  assert.deepEqual(await run, [
    [match.id, 'picture-1'], [match.id, 'picture-2'], [second.id, 'activity'],
  ].map(([slotId, target]) => ({ slotId, target, bytes, mime: 'image/jpeg' })));
  const nextRun = generateModuleIllustrations([second], provider);
  await new Promise(setImmediate);
  pending.get(concept)();
  assert.equal((await nextRun).length, 1);
});

test('executor validates the entire plan, permits 24 unique concepts and rejects 25 before any request', async () => {
  const bytes = await pixel().jpeg().toBuffer();
  let calls = 0;
  const provider = { async generate() { calls++; return { bytes, mime: 'image/jpeg' }; } };
  const inputs = Array.from({ length: 25 }, (_, i) => ({ ...match, id: `slot-${i}`, pairs: [
    { word: `animal ${i}`, imageConcept: `Green frog number ${i}` }, { word: `bird ${i}`, imageConcept: `Blue bird number ${i}` },
  ] }));
  await assert.rejects(generateModuleIllustrations(inputs, provider), failure('limit'));
  await assert.rejects(generateModuleIllustrations([look('slot'), look('slot')], provider), failure('invalid-plan'));
  await assert.rejects(generateModuleIllustrations([look('slot'), { ...match, pairs: [match.pairs[0], match.pairs[0]] }], provider), failure('invalid-plan'));
  await assert.rejects(generateModuleIllustrations([look('slot'), look('late', 'https://example.test')], provider), failure('invalid-plan'));
  assert.equal(calls, 0);
  assert.equal((await generateModuleIllustrations(inputs.slice(0, 12), provider)).length, 24);
  assert.equal(calls, 24);
});

test('executor fails atomically, aborts in-flight work and does not start queued work after a failure', async () => {
  const calls = [];
  const provider = { async generate(value, signal) {
    calls.push({ value, signal });
    if (value === concept) return { bytes: Buffer.alloc(0), mime: 'image/jpeg' };
    return new Promise(() => {});
  } };
  await assert.rejects(generateModuleIllustrations([match], provider), failure());
  assert.deepEqual(calls.map(call => call.value), [concept, 'A white swan']);
  assert.equal(calls[0].signal.aborted, false, 'the invalid response already settled');
  assert.equal(calls[1].signal.aborted, true, 'the pending request was cancelled');
});

test('executor enforces individual and whole-batch deadlines, even when providers ignore abort', async () => {
  for (const options of [{ callMs: 15, batchMs: 1500 }, { callMs: 1500, batchMs: 15 }]) {
    const signals = [];
    const provider = { generate(_, signal) { signals.push(signal); return new Promise(() => {}); } };
    await assert.rejects(generateModuleIllustrations([match], provider, options), failure());
    assert.equal(signals.length, 2);
    assert.ok(signals.every(signal => signal.aborted));
  }
});
