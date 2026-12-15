const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { LanguagePracticeClient, LanguagePracticeClientError } = require('../src/features/language-practice/language-practice-client.ts');

const cover = new Blob(['cover'], { type: 'image/webp' });
const setting = 'You’re at the counter of a café, ready to order.';

const hasCode = code => error => error instanceof LanguagePracticeClientError && error.kind === code;

test('setting suggestion uses the authenticated multipart post with the cover alone', async () => {
  const requests = [];
  const client = new LanguagePracticeClient({ async postLanguagePractice(...args) { requests.push(args); return Response.json({ setting }); } });
  assert.equal(await client.suggestPracticeSetting(cover), setting);
  assert.equal(requests.length, 1);
  const [[url, body]] = requests;
  assert.equal(url, '/api/language-practice/practices/suggest-setting');
  assert.ok(body instanceof FormData);
  assert.deepEqual([...body.keys()], ['image']);
  assert.equal(body.get('image').type, cover.type);
  assert.equal(await body.get('image').text(), await cover.text());
});

test('setting suggestion rejects invalid covers before transport and unusable responses', async () => {
  let calls = 0;
  let response;
  const client = new LanguagePracticeClient({ async postLanguagePractice() { calls++; return response; } });
  for (const image of [new Blob(['svg'], { type: 'image/svg+xml' }), new Blob([], { type: 'image/png' }), new Blob([new Uint8Array(2 * 1024 * 1024 + 1)], { type: 'image/png' })]) {
    await assert.rejects(client.suggestPracticeSetting(image), hasCode('invalid-input'));
  }
  assert.equal(calls, 0);
  for (const result of [{}, { setting: ' ' }, { setting: 'a'.repeat(1001) }, { setting: 'bad\u0000text' }, { setting, extra: true }]) {
    response = Response.json(result);
    await assert.rejects(client.suggestPracticeSetting(cover), hasCode('invalid-response'));
  }
  response = new Response('not JSON');
  await assert.rejects(client.suggestPracticeSetting(cover), hasCode('invalid-response'));
  response = new Response(null, { status: 503 });
  await assert.rejects(client.suggestPracticeSetting(cover), hasCode('unavailable'));
  assert.equal(calls, 7);
});
