'use strict';
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ModuleController, ModuleDocxInterceptor, ModuleOriginGuard } = require('../../dist/modules/module.controller');
const { ModuleService } = require('../../dist/modules/module-service');
const { ConfiguredVerifiedRequestGuard } = require('../../dist/auth/google-auth.providers');
const { LinguaLoopTokenService } = require('../../dist/auth/lingualoop-token.service');
const { InvalidBearerTokenError } = require('../../dist/auth/verified-request.guard');
const { LINGUALOOP_IDENTITY_STORE, LINGUALOOP_SESSION_STORE } = require('../../dist/auth/auth-store.providers');
const { GOOGLE_BROWSER_POLICY, createGoogleBrowserPolicy } = require('../../dist/auth/google-browser-policy');
const { RoleGuard } = require('../../dist/auth/role.guard');
const origin = 'http://localhost:4400';
const owner = '123e4567-e89b-42d3-a456-426614174000';
const sessionId = '223e4567-e89b-42d3-a456-426614174000';

async function start(t) {
  let role = 'teacher';
  const calls = [];
  const service = {};
  for (const method of ['inspect', 'generate', 'editDraft', 'publish', 'listOwned', 'listPublished', 'learnerDetail', 'attempt', 'hint',
    'getDraft', 'createRevision', 'removeDraftActivity', 'appendDraft', 'writingFeedback']) {
    service[method] = (...args) => { calls.push({ method, args }); return { accepted: method }; };
  }
  service.visual = (...args) => {
    calls.push({ method: 'visual', args });
    return { bytes: Buffer.from('illustration-fixture'), mime: 'image/jpeg' };
  };
  class OfflineModule {}
  Module({ controllers: [ModuleController], providers: [ModuleOriginGuard, ModuleDocxInterceptor, ConfiguredVerifiedRequestGuard, RoleGuard,
    { provide: ModuleService, useValue: service },
    { provide: GOOGLE_BROWSER_POLICY, useValue: createGoogleBrowserPolicy({ callbackUrl: `${origin}/auth/google/callback`, webOrigin: origin }) },
    { provide: LinguaLoopTokenService, useValue: { async verifyBearerToken(token) {
      if (token !== 'verified') throw new InvalidBearerTokenError();
      return { issuer: 'local', subject: owner, sessionId };
    } } },
    { provide: LINGUALOOP_IDENTITY_STORE, useValue: { async findOwnerByIdentity() { return owner; }, async findAccountByOwner() { return { name: 'Test', email: 'test@example.test', role }; } } },
    { provide: LINGUALOOP_SESSION_STORE, useValue: { async isSessionActive() { return true; } } },
  ] })(OfflineModule);
  const app = await NestFactory.create(OfflineModule, { logger: false });
  t.after(() => app.close());
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${app.getHttpServer().address().port}/language-practice/modules`;
  return { calls, role: value => { role = value; }, request: (path, options = {}) => fetch(base + path, { ...options, headers: { authorization: 'Bearer verified', origin, ...options.headers } }) };
}
function upload(plan) {
  const body = new FormData();
  body.append('docx', new Blob(['fixture']), 'fixture.docx');
  if (plan !== undefined) body.append('plan', JSON.stringify(plan));
  return body;
}
function uploadWithSettings(plan, settings) { const body = upload(plan); body.append('settings', JSON.stringify(settings)); return body; }
async function expect(response, status, method) {
  assert.equal(response.status, status, await response.clone().text());
  if (method) assert.deepEqual(await response.json(), { accepted: method });
}

test('module catalogue uses the verified identity for completion and is not cacheable', async t => {
  const api = await start(t);
  api.role('student');
  const response = await api.request('');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(api.calls, [{ method: 'listPublished', args: [owner] }]);
});

test('draft edits require teacher authentication and the same origin, and never call publish', async t => {
  const api = await start(t);
  const update = { activityId: 'activity-id', prompt: 'New prompt', answers: ['Frog'] };
  const patch = { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(update) };
  await expect(await api.request('/drafts/module-id', { ...patch, headers: { ...patch.headers, authorization: 'Bearer invalid' } }), 401);
  await expect(await api.request('/drafts/module-id', { ...patch, headers: { ...patch.headers, origin: 'https://other.example' } }), 403);
  api.role('student');
  await expect(await api.request('/drafts/module-id', patch), 403);
  api.role('teacher');
  const response = await api.request('/drafts/module-id', patch);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  await expect(response, 200, 'editDraft');
  assert.deepEqual(api.calls, [{ method: 'editDraft', args: [owner, 'module-id', update] }]);
});

test('revision routes are teacher-only, origin-protected for writes, and preserve exact endpoint arguments', async t => {
  const api = await start(t);
  const multipart = upload([{ sectionId: '5.1', counts: { 'fill-blank': 1 } }]);
  await expect(await api.request('/drafts/module-id'), 200, 'getDraft');
  api.role('student');
  await expect(await api.request('/module-id/revisions', { method: 'POST' }), 403);
  api.role('teacher');
  await expect(await api.request('/module-id/revisions', { method: 'POST', headers: { origin: 'https://other.example' } }), 403);
  await expect(await api.request('/module-id/revisions', { method: 'POST', headers: { origin } }), 200, 'createRevision');
  await expect(await api.request('/drafts/module-id/activities/activity-id/remove', { method: 'POST', headers: { origin } }), 200, 'removeDraftActivity');
  await expect(await api.request('/drafts/module-id/append', { method: 'POST', body: multipart, headers: { origin } }), 201, 'appendDraft');
  assert.deepEqual(api.calls.slice(0, 3).map(call => [call.method, ...call.args.slice(0, 3)]), [
    ['getDraft', owner, 'module-id'], ['createRevision', owner, 'module-id'],
    ['removeDraftActivity', owner, 'module-id', 'activity-id'],
  ]);
  assert.equal(api.calls[3].method, 'appendDraft');
  assert.equal(api.calls[3].args[0], owner);
  assert.equal(api.calls[3].args[1], 'module-id');
  assert.ok(Buffer.isBuffer(api.calls[3].args[2]));
  assert.deepEqual(api.calls[3].args[3], [{ sectionId: '5.1', counts: { 'fill-blank': 1 } }]);
});

test('writing feedback is private, learner-only, and same-origin', async t => {
  const api = await start(t);
  const path = '/module-id/sections/5.2/writing-feedback';
  const submission = { text: 'I visited Rome.' };
  const request = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(submission) };
  await expect(await api.request(path, request), 403);
  api.role('student');
  await expect(await api.request(path, { ...request, headers: { ...request.headers, authorization: 'Bearer invalid' } }), 401);
  await expect(await api.request(path, { ...request, headers: { ...request.headers, origin: 'https://other.example' } }), 403);
  const response = await api.request(path, request);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  await expect(response, 200, 'writingFeedback');
  assert.deepEqual(api.calls, [{ method: 'writingFeedback', args: [owner, 'module-id', '5.2', submission] }]);
});

test('teacher auth and Origin precede DOCX parsing; generation and publication are separate', async t => {
  const api = await start(t);
  await expect(await api.request('/inspect', { method: 'POST', body: upload(), headers: { authorization: 'Bearer invalid' } }), 401);
  api.role('student');
  await expect(await api.request('/drafts', { method: 'POST', body: upload([]) }), 403);
  api.role('teacher');
  await expect(await api.request('/inspect', { method: 'POST', body: upload(), headers: { origin: 'https://other.example' } }), 403);
  await expect(await api.request('/inspect', { method: 'POST', body: upload([]) }), 400);
  assert.deepEqual(api.calls, []);
  await expect(await api.request('/inspect', { method: 'POST', body: upload() }), 200, 'inspect');
  const plan = [{ sectionId: '5.1', counts: { 'look-write': 2 } }];
  await expect(await api.request('/drafts', { method: 'POST', body: uploadWithSettings(plan, { difficulty: 'easy', englishLevel: 'A2' }) }), 201, 'generate');
  assert.equal(api.calls[0].args[0].every(byte => byte === 0), true);
  assert.equal(api.calls[1].args[1].every(byte => byte === 0), true);
  assert.deepEqual([api.calls[1].args[0], api.calls[1].args[2], api.calls[1].args[3]], [owner, plan, { difficulty: 'easy', englishLevel: 'A2' }]);
  await expect(await api.request('/module-id/publish', { method: 'POST' }), 200, 'publish');
  assert.deepEqual(api.calls[2].args, [owner, 'module-id']);
});

test('student read and attempt routes use verified identity and are not teacher operations', async t => {
  const api = await start(t);
  const problem = { method: 'POST', body: JSON.stringify({ text: 'Rome' }), headers: { 'content-type': 'application/json' } };
  await expect(await api.request('/module-id', {}), 403);
  await expect(await api.request('/module-id/activities/act-id/attempts', problem), 403);
  api.role('student');
  await expect(await api.request('/module-id/publish', { method: 'POST' }), 403);
  await expect(await api.request('/module-id', {}), 200, 'learnerDetail');
  await expect(await api.request('/module-id/activities/act-id/attempts', problem), 201, 'attempt');
  const hint = await api.request('/module-id/activities/act-id/hint');
  assert.equal(hint.headers.get('cache-control'), 'private, no-store');
  await expect(hint, 200, 'hint');
  assert.deepEqual(api.calls.map(c => c.args), [[owner, 'module-id'], [owner, 'module-id', 'act-id', { text: 'Rome' }], [owner, 'module-id', 'act-id']]);
});

test('illustration fetch requires a verified learner or teacher and stays out of shared caches', async t => {
  const api = await start(t);
  const path = '/module-id/activities/act-id/visuals/picture-1';
  await expect(await api.request(path, { headers: { authorization: 'Bearer invalid' } }), 401);
  api.role('admin');
  await expect(await api.request(path), 403);
  assert.deepEqual(api.calls, []);
  for (const role of ['teacher', 'student']) {
    api.role(role);
    const response = await api.request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await response.text(), 'illustration-fixture');
    assert.deepEqual(api.calls.at(-1).args, [owner, role, 'module-id', 'act-id', 'picture-1']);
  }
});
