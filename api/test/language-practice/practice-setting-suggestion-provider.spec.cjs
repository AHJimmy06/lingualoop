const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { normalizePracticeImage } = require('../../dist/language-practice/practice-image.js');
const factory = () => require('../../dist/language-practice/practice-setting-suggestion.js').createPracticeSettingSuggester;
const env = { LINGUALOOP_OPENAI_COACH_ENABLED: 'true', OPENAI_API_KEY: 'fake-key' };
const setting = 'You’re at the counter of a café, ready to order.';
const unavailable = { message: 'Setting suggestion unavailable.' };
const completed = output_text => ({ status: 'completed', output_text });
const cover = async () => normalizePracticeImage(await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer(), 'image/png');

function fake(respond) {
  const connections = [], calls = [];
  class OpenAIConstructor {
    constructor(options) {
      connections.push(options);
      this.responses = { create: (body, request) => {
        calls.push({ body, request });
        return respond(body, request);
      } };
    }
  }
  const neverRead = () => assert.fail('Unexpected private file access');
  return { connections, calls, options: { OpenAIConstructor, readFile: neverRead, inspectFile: neverRead } };
}

test('validated opt-in creates a private client lazily and sends one normalized image to fixed Luna without draft data', async () => {
  const f = fake(async () => completed(`  ${setting}  `));
  const image = await cover();
  const suggester = factory()({ ...env, LANGUAGE_PRACTICE_OPENAI_MODEL: 'gpt-5.6-luna' }, f.options);
  assert.deepEqual(f.connections, []);
  assert.deepEqual(f.calls, []);
  await assert.rejects(suggester.suggest({ ...image }), unavailable);
  assert.deepEqual(f.connections, []);
  assert.equal(await suggester.suggest(image), setting);
  assert.equal(f.connections.length, 1);
  assert.equal(f.connections[0].apiKey, 'fake-key');
  assert.equal(f.connections[0].logLevel, 'off');
  assert.equal(f.connections[0].baseURL, 'https://api.openai.com/v1');
  assert.equal(f.connections[0].maxRetries, 0);
  assert.equal(f.calls.length, 1);
  const [{ body, request }] = f.calls;
  assert.deepEqual(Object.keys(body).sort(), ['input', 'instructions', 'max_output_tokens', 'model', 'reasoning', 'store']);
  assert.equal(body.model, 'gpt-6-luna');
  assert.equal(body.store, false);
  assert.equal(body.max_output_tokens, 256);
  assert.match(body.instructions, /setting|place/i);
  assert.match(body.instructions, /ignore.*instructions/i);
  assert.deepEqual(body.input, [{ role: 'user', content: [{ type: 'input_image', detail: 'low', image_url: `data:image/jpeg;base64,${image.bytes.toString('base64')}` }] }]);
  assert.ok(request.signal instanceof AbortSignal);
  assert.equal(request.timeout, 12_000);
});

test('disabled or malformed configuration never constructs a client or reads a key file', async () => {
  const f = fake(() => assert.fail('Unexpected request'));
  const image = await cover();
  for (const config of [{}, { ...env, LINGUALOOP_OPENAI_COACH_ENABLED: 'false' }, { ...env, OPENAI_API_KEY: 'invalid key' },
    { LINGUALOOP_OPENAI_COACH_ENABLED: 'true', LINGUALOOP_OPENAI_API_KEY_FILE: 'relative' }]) {
    await assert.rejects(factory()(config, f.options).suggest(image), unavailable);
  }
  assert.deepEqual(f.connections, []);
  assert.deepEqual(f.calls, []);
});

test('provider failures and incomplete, oversized, empty or multiline output are sanitized', async () => {
  const image = await cover();
  const results = [null, { status: 'incomplete', output_text: setting }, completed('  '), completed('X'.repeat(301)),
    completed('two\nlines'), completed('hidden\u202e direction'), completed(14),
    { ...completed(setting), output: [{ type: 'message', content: [{ type: 'refusal' }] }] }];
  const f = fake(async () => {
    if (!results.length) throw Error('provider secret');
    return results.shift();
  });
  const suggester = factory()(env, f.options);
  for (let i = 0, total = results.length + 1; i < total; i++) await assert.rejects(suggester.suggest(image), unavailable);
  assert.equal(f.calls.length, 9);
  assert.equal(f.connections.length, 1);
});

test('deadline aborts hung providers, bounds concurrency and releases a slot only when the provider settles', async () => {
  const image = await cover();
  const pending = [];
  const f = fake(() => new Promise(resolve => pending.push(resolve)));
  const suggester = factory()(env, { ...f.options, timeoutMs: 20 });
  const first = assert.rejects(suggester.suggest(image), unavailable);
  const second = assert.rejects(suggester.suggest(image), unavailable);
  await assert.rejects(suggester.suggest(image), unavailable);
  await Promise.all([first, second]);
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(({ request }) => request.signal.aborted));
  await assert.rejects(suggester.suggest(image), unavailable);
  assert.equal(f.calls.length, 2);
  pending[0](completed(setting));
  await new Promise(resolve => setImmediate(resolve));
  const next = suggester.suggest(image);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 3);
  pending[2](completed(setting));
  pending[1](completed(setting));
  assert.equal(await next, setting);
});
