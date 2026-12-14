const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const sharp = require('sharp');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ConfiguredVerifiedRequestGuard } = require('../../dist/auth/google-auth.providers.js');
const { LinguaLoopTokenService } = require('../../dist/auth/lingualoop-token.service.js');
const { InvalidBearerTokenError } = require('../../dist/auth/verified-request.guard.js');
const { LINGUALOOP_IDENTITY_STORE, LINGUALOOP_SESSION_STORE } = require('../../dist/auth/auth-store.providers.js');
const { GOOGLE_BROWSER_POLICY, createGoogleBrowserPolicy } = require('../../dist/auth/google-browser-policy.js');
const { RoleGuard } = require('../../dist/auth/role.guard.js');
const { PracticeCatalogueController } = require('../../dist/language-practice/practice-catalogue.controller.js');
const { PRACTICE_CATALOGUE_STORE } = require('../../dist/language-practice/practice-catalogue.js');
const { LANGUAGE_PRACTICE_REPORT_STORE } = require('../../dist/language-practice/language-practice-session.providers.js');
const { MAX_PRACTICE_IMAGE_BYTES } = require('../../dist/language-practice/practice-image.js');
const origin = 'http://localhost:4400';
const owner = '123e4567-e89b-42d3-a456-426614174000';
const sessionId = '223e4567-e89b-42d3-a456-426614174000';
const setting = 'You’re at the counter of a café, ready to order.';
const invalidImage = { statusCode: 400, message: 'Invalid practice image.', error: 'Bad Request' };
const unavailable = { statusCode: 503, message: 'Setting suggestion unavailable.' };

async function start(t, suggest) {
  let role = 'teacher';
  let active = true;
  const modelCalls = [], writes = [];
  class OfflineModule {}
  Module({ controllers: [PracticeCatalogueController], providers: [
    ConfiguredVerifiedRequestGuard, RoleGuard,
    { provide: GOOGLE_BROWSER_POLICY, useValue: createGoogleBrowserPolicy({ callbackUrl: `${origin}/auth/google/callback`, webOrigin: origin }) },
    { provide: LinguaLoopTokenService, useValue: { async verifyBearerToken(token) {
      if (token !== 'verified') throw new InvalidBearerTokenError();
      return { issuer: 'local', subject: owner, sessionId };
    } } },
    { provide: LINGUALOOP_IDENTITY_STORE, useValue: { async findOwnerByIdentity() { return owner; }, async findAccountByOwner() { return { name: 'Test Account', email: 'test@example.test', role }; } } },
    { provide: LINGUALOOP_SESSION_STORE, useValue: { async isSessionActive() { return active; } } },
    { provide: PRACTICE_CATALOGUE_STORE, useValue: { async create(...args) { writes.push(args); throw Error('Unexpected write'); } } },
    { provide: LANGUAGE_PRACTICE_REPORT_STORE, useValue: {} },
    ...(suggest ? [{ provide: 'PRACTICE_SETTING_SUGGESTER', useValue: { async suggest(image) {
      modelCalls.push(image);
      return suggest(image);
    } } }] : []),
  ] })(OfflineModule);
  const app = await NestFactory.create(OfflineModule, { logger: false });
  t.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${app.getHttpServer().address().port}/language-practice/practices/suggest-setting`;
  return { modelCalls, writes, role(value) { role = value; }, revoke() { active = false; },
    post(body, headers = {}) { return fetch(base, { method: 'POST', body, headers: { authorization: 'Bearer verified', origin, ...headers } }); },
  };
}

const png = () => sharp({ create: { width: 8, height: 6, channels: 4, background: '#a2336688' } }).png().withMetadata().toBuffer();
function upload(bytes, type = 'image/png', field = 'image') {
  const form = new FormData();
  form.append(field, new Blob([bytes], { type }), 'private-filename.png');
  return form;
}
async function expect(response, status, body) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), body);
}

test('explicit suggestion accepts only the cover and supplies a normalized JPEG without metadata or persistence', async t => {
  const bytes = await png();
  const api = await start(t, async image => {
    assert.deepEqual(Object.keys(image).sort(), ['bytes', 'mime']);
    assert.equal(image.mime, 'image/jpeg');
    const meta = await sharp(image.bytes).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.hasAlpha, false);
    assert.equal(meta.exif, undefined);
    assert.deepEqual([meta.width, meta.height], [8, 6]);
    return setting;
  });
  await expect(await api.post(upload(bytes)), 200, { setting });
  assert.equal(api.modelCalls.length, 1);
  assert.ok(api.modelCalls[0].bytes.every(byte => byte === 0));
  assert.deepEqual(api.writes, []);
});

test('verified teacher and allowed Origin gates precede parsing', async t => {
  const api = await start(t, () => setting);
  const badHeaders = { 'content-type': 'multipart/form-data' };
  const malformed = 'private-malformed-body';
  for (const authorization of ['', 'Bearer unverified']) {
    await expect(await api.post(malformed, { ...badHeaders, authorization }), 401, { statusCode: 401, message: 'Unauthorized.' });
  }
  for (const role of ['student', 'admin']) {
    api.role(role);
    await expect(await api.post(malformed, badHeaders), 403, { statusCode: 403, message: 'Forbidden.' });
  }
  api.role('teacher');
  for (const value of ['', 'https://foreign.example', `${origin}/extra`]) {
    await expect(await api.post(malformed, { ...badHeaders, origin: value }), 403, { statusCode: 403, message: 'Forbidden.' });
  }
  api.revoke();
  await expect(await api.post(malformed, badHeaders), 401, { statusCode: 401, message: 'Unauthorized.' });
  assert.deepEqual(api.modelCalls, []);
  assert.deepEqual(api.writes, []);
});

test('invalid image, encodings, extra fields/files and malformed or oversized multipart do not reach the model', async t => {
  const api = await start(t, () => setting);
  const bytes = await png();
  const metadata = upload(bytes); metadata.append('metadata', 'private-draft');
  const repeated = upload(bytes); repeated.append('image', new Blob([bytes], { type: 'image/png' }), 'second.png');
  for (const body of [new FormData(), upload(bytes, 'image/png', 'private-field'), metadata, repeated,
    upload(bytes, 'image/jpeg'), upload(Buffer.alloc(0)), upload(bytes.subarray(0, -12)), upload(Buffer.from('<svg/>'))]) {
    await expect(await api.post(body), 400, invalidImage);
  }
  await expect(await api.post('{"image":"private-data"}', { 'content-type': 'application/json' }), 400, invalidImage);
  await expect(await api.post('private-malformed-body', { 'content-type': 'multipart/form-data' }), 400, invalidImage);
  await expect(await api.post(upload(Buffer.alloc(MAX_PRACTICE_IMAGE_BYTES + 1))), 413,
    { statusCode: 413, message: 'Practice image too large.' });
  assert.deepEqual(api.modelCalls, []);
  assert.deepEqual(api.writes, []);
});

test('unconfigured or failed suggestion is generic and does not save or expose the image', async t => {
  const bytes = await png();
  const disabled = await start(t);
  await expect(await disabled.post(upload(bytes)), 503, unavailable);
  assert.deepEqual(disabled.writes, []);
  const failed = await start(t, () => { throw Error('private provider details'); });
  await expect(await failed.post(upload(bytes)), 503, unavailable);
  assert.equal(failed.modelCalls.length, 1);
  assert.ok(failed.modelCalls[0].bytes.every(byte => byte === 0));
  assert.deepEqual(failed.writes, []);
});
