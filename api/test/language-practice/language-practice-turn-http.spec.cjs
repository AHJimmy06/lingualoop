const test = require('node:test');
const assert = require('node:assert/strict');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ConfiguredVerifiedRequestGuard } = require('../../dist/auth/google-auth.providers.js');
const { LinguaLoopTokenService } = require('../../dist/auth/lingualoop-token.service.js');
const { LINGUALOOP_IDENTITY_STORE, LINGUALOOP_SESSION_STORE } = require('../../dist/auth/auth-store.providers.js');
const { InvalidBearerTokenError } = require('../../dist/auth/verified-request.guard.js');
const { LanguagePracticeTurnController } = require('../../dist/language-practice/language-practice-turn.controller.js');
const { LANGUAGE_PRACTICE_SESSION_STORE, LANGUAGE_PRACTICE_TURN_STORE } = require('../../dist/language-practice/language-practice-session.providers.js');
const { LANGUAGE_PRACTICE_TURN_SERVICE } = require('../../dist/language-practice/language-practice-turn.providers.js');
const { LanguagePracticeTurnAdmissionError } = require('../../dist/language-practice/language-practice-turn-store.js');
const { LanguagePracticeTurnService, PracticeTurnUnavailableError } = require('../../dist/language-practice/language-practice-turn.service.js');

const token = 'test-access-token';
const ownerId = '550e8400-e29b-41d4-a716-446655440000';
const otherOwnerId = '550e8400-e29b-41d4-a716-446655440001';
const sessionId = '123e4567-e89b-42d3-a456-426614174000';
const clientTurnId = '323e4567-e89b-42d3-a456-426614174000';
const row = {
  id: sessionId, status: 'ACTIVE', level: 'B1', topic: 'travel', durationMinutes: 10,
  startedAt: '2026-09-24T12:00:00.000Z', expiresAt: '2026-09-24T12:10:00.000Z',
  remainingMs: 600000, turnInProgress: false,
};

async function createServer(t, overrides = {}) {
  const calls = { create: [], session: [], completed: [], turns: [], diagnostics: [] };
  class TestModule {}
  Module({
    controllers: [LanguagePracticeTurnController],
    providers: [
      { provide: LANGUAGE_PRACTICE_SESSION_STORE, useValue: {
        async createSession(owner, setup) { calls.create.push({ owner, setup }); return row; },
        async getSession(owner, id) {
          calls.session.push({ owner, id });
          if (overrides.sessionFailure) throw new Error('SECRET response session sentinel');
          return owner === ownerId && id === sessionId ? { ...row, openingQuestion: 'Where would you like to travel?' } : null;
        },
      } },
      { provide: LANGUAGE_PRACTICE_TURN_STORE, useValue: { async listCompletedTurns(owner, id) {
        calls.completed.push({ owner, id });
        if (overrides.listCompletedTurns) return overrides.listCompletedTurns(owner, id);
        return [{ sequence: 1, transcript: 'Hello', assistantResponse: 'Good!', completedAt: '2026-09-24T12:01:00.000Z' }];
      } } },
      { provide: LANGUAGE_PRACTICE_TURN_SERVICE, useValue: overrides.turnService ?? {
        reportResponseSessionFailure() { calls.diagnostics.push('response_session'); },
        async processTurn(owner, id, client, audio) {
          calls.turns.push({ owner, id, client, audio, audioAtCall: Buffer.from(audio.buffer) });
          if (overrides.processTurn) return overrides.processTurn(owner, id, client, audio);
          return { turn: { id: '423e4567-e89b-42d3-a456-426614174000', clientTurnId: client, sequence: 1,
            status: 'COMPLETED', transcript: 'Hello', assistantResponse: 'Good!', completedAt: '2026-09-24T12:01:00.000Z' }, audioWav: Buffer.from('wav') };
        },
      } },
      { provide: LinguaLoopTokenService, useValue: { async verifyBearerToken(value) {
        if (value !== token) throw new InvalidBearerTokenError();
        return { issuer: 'local', subject: '550e8400-e29b-41d4-a716-446655440002', sessionId };
      } } },
      { provide: LINGUALOOP_IDENTITY_STORE, useValue: { async findOwnerByIdentity() { return overrides.verifiedOwner ?? ownerId; }, async findAccountByOwner() { return { name: 'Student', email: 'student@example.test', role: overrides.role ?? 'student' }; } } },
      { provide: LINGUALOOP_SESSION_STORE, useValue: { async isSessionActive(owner, session) { return owner === (overrides.verifiedOwner ?? ownerId) && session === sessionId; } } },
      ConfiguredVerifiedRequestGuard,
      require('../../dist/auth/role.guard.js').RoleGuard,
    ],
  })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  if (overrides.onStreamClose) {
    app.getHttpServer().on('request', (request, response) => {
      if (request.url.endsWith('/turns/stream')) response.once('close', overrides.onStreamClose);
    });
  }
  t.after(async () => { await app.close(); });
  const address = app.getHttpServer().address();
  return { base: `http://127.0.0.1:${address.port}`, calls };
}

const authHeaders = { authorization: `Bearer ${token}` };
test('unconfigured turn processing returns explicit 503 and wipes audio instead of hiding the route', async () => {
  const controller = new LanguagePracticeTurnController({}, {}, undefined);
  const buffer = Buffer.from('test audio');
  await assert.rejects(
    controller.createTurn(sessionId, { clientTurnId }, { buffer, mimetype: 'audio/webm' }, { verifiedIdentity: { ownerId } }),
    error => error.getStatus() === 503 && /not configured/.test(error.message),
  );
  assert.deepEqual(buffer, Buffer.alloc(buffer.length));
});

async function assertStatus(response, expected) {
  if (response.status !== expected) {
    const body = (await response.text()).slice(0, 300);
    assert.equal(response.status, expected, `HTTP ${response.status}; bounded response body: ${body}`);
  }
}
function multipart(audio = new Blob(['encoded audio'], { type: 'audio/webm' }), turnId = clientTurnId) {
  const form = new FormData();
  form.append('clientTurnId', turnId);
  if (audio) form.append('audio', audio, 'turn.webm');
  return form;
}

test('missing verified identity still wipes an already parsed upload', async () => {
  const buffer = Buffer.from('private audio bytes');
  const controller = new LanguagePracticeTurnController({}, {}, {
    async processTurn() { assert.fail('turn processing must not run without verified identity'); },
  });
  await assert.rejects(
    controller.createTurn(sessionId, { clientTurnId }, { buffer, mimetype: 'audio/webm' }, {}),
    (error) => error.getStatus() === 503,
  );
  assert.deepEqual(buffer, Buffer.alloc(buffer.length));
});

test('multipart turns return original turn fields and fresh owner-scoped detail, then wipe uploaded audio', async (t) => {
  const { base, calls } = await createServer(t);
  const denied = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', body: multipart() });
  assert.equal(denied.status, 401);
  assert.equal(calls.turns.length, 0, 'guard rejects before multipart controller handling');
  const response = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart() });
  await assertStatus(response, 201);
  assert.deepEqual(await response.json(), {
    id: '423e4567-e89b-42d3-a456-426614174000', clientTurnId, sequence: 1, status: 'COMPLETED',
    transcript: 'Hello', assistantResponse: 'Good!', completedAt: '2026-09-24T12:01:00.000Z',
    audioBase64: Buffer.from('wav').toString('base64'), audioMimeType: 'audio/wav',
    session: { ...row, turns: [{ sequence: 1, transcript: 'Hello', assistantResponse: 'Good!', completedAt: '2026-09-24T12:01:00.000Z' }] },
  });
  assert.equal(calls.turns[0].owner, ownerId);
  assert.equal(calls.turns[0].id, sessionId);
  assert.equal(calls.turns[0].audio.mimeType, 'audio/webm');
  assert.deepEqual(calls.turns[0].audio.buffer, Buffer.alloc(calls.turns[0].audioAtCall.length));
  assert.deepEqual(calls.session, [{ owner: ownerId, id: sessionId }]);
  assert.deepEqual(calls.completed, [{ owner: ownerId, id: sessionId }]);
});

test('invalid form, MIME, and admission failures do not leak diagnostics or cross owner data', async (t) => {
  const { base } = await createServer(t, { async processTurn() { throw new LanguagePracticeTurnAdmissionError('not_found'); } });
  const malformed = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart(null) });
  assert.equal(malformed.status, 400);
  const invalidMime = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart(new Blob(['no'], { type: 'text/plain' })) });
  assert.equal(invalidMime.status, 400);
  const missing = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart() });
  await assertStatus(missing, 404);
  assert.doesNotMatch(await missing.text(), /not_found|diagnostic/i);

  const deniedOwner = await createServer(t, { async processTurn(owner) {
    assert.equal(owner, ownerId);
    throw new LanguagePracticeTurnAdmissionError('not_found');
  } });
  const hidden = await fetch(`${deniedOwner.base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart() });
  await assertStatus(hidden, 404);
});

test('multipart caps reject oversized audio and extra fields/files', async (t) => {
  const { base, calls } = await createServer(t);
  const oversized = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, {
    method: 'POST', headers: authHeaders,
    body: multipart(new Blob([Buffer.alloc(32 * 1024 * 1024 + 1)], { type: 'audio/webm' })),
  });
  assert.equal(oversized.status, 413);

  const extraField = new FormData();
  extraField.append('clientTurnId', clientTurnId);
  extraField.append('unexpected', 'extra');
  extraField.append('audio', new Blob(['audio'], { type: 'audio/webm' }), 'turn.webm');
  const fieldsResponse = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, {
    method: 'POST', headers: authHeaders, body: extraField,
  });
  assert.equal(fieldsResponse.status, 400);

  const extraFile = multipart();
  extraFile.append('audio', new Blob(['second'], { type: 'audio/webm' }), 'second.webm');
  const filesResponse = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, {
    method: 'POST', headers: authHeaders, body: extraFile,
  });
  assert.equal(filesResponse.status, 400);
  assert.equal(calls.turns.length, 0, 'rejected uploads never reach turn processing');
});

test('fresh-session failures return generic 503 and emit only the fixed response stage code', async (t) => {
  const { base, calls } = await createServer(t, { sessionFailure: true });
  const response = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart() });
  await assertStatus(response, 503);
  const body = await response.text();
  assert.doesNotMatch(body, /SECRET|response session sentinel|diagnostic/i);
  assert.deepEqual(calls.diagnostics, ['response_session']);
});

test('replayed turns return null audio without paid inference fields', async (t) => {
  const { base } = await createServer(t, { async processTurn(owner, id, client, audio) {
    return { turn: { id: '423e4567-e89b-42d3-a456-426614174000', clientTurnId: client, sequence: 1,
      status: 'COMPLETED', transcript: 'Previously saved', assistantResponse: 'Already answered', completedAt: '2026-09-24T12:01:00.000Z' }, audioWav: null };
  } });
  const response = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart() });
  await assertStatus(response, 201);
  const payload = await response.json();
  assert.equal(payload.transcript, 'Previously saved');
  assert.equal(payload.audioBase64, null);
  assert.equal(payload.audioMimeType, null);
});

test('returns a repeat signal only for confirmed failure and still wipes the recording', async (t) => {
  for (const repeat of [true, false]) {
    const { base, calls } = await createServer(t, { processTurn() { throw new PracticeTurnUnavailableError(repeat); } });
    const response = await fetch(`${base}/language-practice/sessions/${sessionId}/turns`, { method: 'POST', headers: authHeaders, body: multipart() });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { statusCode: 503, message: 'Language practice turn is unavailable.', ...(repeat ? { code: 'repeat_response' } : {}) });
    assert.equal(calls.turns.length, 1);
    assert.deepEqual(calls.turns[0].audio.buffer, Buffer.alloc(calls.turns[0].audio.buffer.length));
    assert.deepEqual(calls.session, []);
  }
});

const streamTranscript = 'Actual STT: a train\nthen a ferry.';
const turnId = '423e4567-e89b-42d3-a456-426614174000';
const completedAt = '2026-09-24T12:01:00.000Z';
const assistantResponse = 'Where did you take the ferry?';
const wav = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex');
const progress = { type: 'transcript', clientTurnId, turnId, transcript: streamTranscript };

function streamFixture(options = {}) {
  const calls = { reserve: [], stt: [], coach: [], tts: [], complete: [], fail: [], diagnostics: [] };
  const pending = { id: turnId, clientTurnId, sequence: 1, status: 'PROCESSING', leaseToken: 'lease',
    transcript: null, assistantResponse: null, completedAt: null };
  let persisted;
  const turnService = new LanguagePracticeTurnService({
    turnStore: {
      async reserveTurn(...args) {
        calls.reserve.push(args);
        if (args[0] !== ownerId || args[1] !== sessionId) throw new LanguagePracticeTurnAdmissionError('not_found');
        return persisted ? { turn: persisted, replay: true } : { turn: pending, replay: false };
      },
      async completeTurn(owner, session, turn, lease, transcript, reply) {
        calls.complete.push([owner, session, turn, lease]);
        persisted = { ...pending, status: 'COMPLETED', transcript, assistantResponse: reply, completedAt };
        return true;
      },
      async failTurn(...args) { calls.fail.push(args); return options.failureConfirmed ?? false; },
    },
    sessions: { async getOwnedSession() { return { level: 'B1', topic: 'travel', difficulty: null, activity: options.activity }; } },
    history: { async getCompletedHistory() { return []; } },
    speechToText: { async transcribeBounded(buffer, mimeType) {
      calls.stt.push({ buffer, atCall: Buffer.from(buffer), mimeType });
      return streamTranscript;
    } },
    coach: { async respond(input) {
      calls.coach.push(input.transcript);
      await options.coachGate;
      return { assistantResponse, correctedPhrase: '', feedback: '' };
    } },
    synthesis: { async synthesizeLocal(...args) {
      calls.tts.push(args);
      if (options.ttsFailure) throw new Error('Private TTS provider sentinel');
      return wav;
    } },
    diagnostics: { report(...args) { calls.diagnostics.push(args); } },
  });
  return {
    turnService, calls,
    async listCompletedTurns(owner, session) {
      assert.equal(owner, ownerId);
      assert.equal(session, sessionId);
      return persisted ? [{ sequence: 1, transcript: persisted.transcript, assistantResponse: persisted.assistantResponse, completedAt }] : [];
    },
  };
}

function streamRequest(base, options = {}) {
  return fetch(`${base}/language-practice/sessions/${sessionId}/turns/stream`, {
    method: 'POST', headers: authHeaders, body: multipart(), signal: AbortSignal.timeout(5000), ...options,
  });
}

function assertStream(response) {
  assert.equal(response.status, 201);
  assert.match(response.headers.get('content-type'), /^application\/x-ndjson(?:;|$)/i);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
}

async function* readEvents(response) {
  const decoder = new TextDecoder();
  let pending = '';
  for await (const bytes of response.body) {
    pending += decoder.decode(bytes, { stream: true });
    let newline;
    while ((newline = pending.indexOf('\n')) !== -1) {
      yield JSON.parse(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
    }
  }
  assert.equal(pending + decoder.decode(), '', 'every event is newline terminated');
}

async function collectEvents(response) {
  const events = [];
  for await (const event of readEvents(response)) events.push(event);
  return events;
}

function expectedResult(reply, audio) {
  return {
    id: turnId, clientTurnId, sequence: 1, status: 'COMPLETED', transcript: streamTranscript,
    assistantResponse: reply, completedAt, audioMimeType: audio ? 'audio/wav' : null,
    audioBase64: audio ? audio.toString('base64') : null,
    session: { ...row, turns: [{ sequence: 1, transcript: streamTranscript, assistantResponse: reply, completedAt }] },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('stream shows actual STT while coach is blocked and then emits exactly the committed legacy DTO with WAV', async (t) => {
  const coach = deferred();
  const fixture = streamFixture({ coachGate: coach.promise });
  const server = await createServer(t, fixture);
  const events = (async function* () {
    const response = await streamRequest(server.base);
    await assertStatus(response, 201);
    assertStream(response);
    yield* readEvents(response);
  })();
  try {
    assert.deepEqual(await events.next(), { value: progress, done: false });
    assert.deepEqual(fixture.calls.coach, [streamTranscript]);
    assert.deepEqual(fixture.calls.tts, []);
    assert.deepEqual(fixture.calls.complete, []);
    assert.deepEqual(server.calls.session, []);
  } finally {
    coach.resolve();
  }
  const legacyServer = await createServer(t, streamFixture());
  const legacy = await fetch(`${legacyServer.base}/language-practice/sessions/${sessionId}/turns`, {
    method: 'POST', headers: authHeaders, body: multipart(),
  });
  await assertStatus(legacy, 201);
  assert.match(legacy.headers.get('content-type'), /^application\/json/);
  const legacyResult = await legacy.json();
  assert.deepEqual(legacyResult, expectedResult(assistantResponse, wav));
  assert.deepEqual(await events.next(), { value: { type: 'result', result: legacyResult }, done: false });
  assert.deepEqual(await events.next(), { value: undefined, done: true });
  assert.deepEqual(fixture.calls.reserve, [[ownerId, sessionId, clientTurnId], [ownerId, sessionId, clientTurnId]]);
  assert.deepEqual(fixture.calls.complete, [[ownerId, sessionId, turnId, 'lease']]);
  assert.deepEqual(fixture.calls.tts, [[assistantResponse, 'en']]);
  assert.deepEqual(server.calls.session, [{ owner: ownerId, id: sessionId }]);
  assert.deepEqual(server.calls.completed, [{ owner: ownerId, id: sessionId }]);
  const [stt] = fixture.calls.stt;
  assert.equal(stt.mimeType, 'audio/webm');
  assert.deepEqual(stt.atCall, Buffer.from('encoded audio'));
  assert.deepEqual(stt.buffer, Buffer.alloc(stt.atCall.length));
});

test('stream rejects unverified, non-student, invalid upload and wrong-owner requests before progress', async (t) => {
  for (const scenario of [
    { request: { headers: {} }, status: 401, message: 'Unauthorized.' },
    { server: { role: 'teacher' }, status: 403, message: 'Forbidden.' },
    { request: { body: multipart(null) }, status: 400, message: 'Invalid practice audio.', error: 'Bad Request' },
    { server: { verifiedOwner: otherOwnerId }, status: 404, message: 'Not found.', reserve: [[otherOwnerId, sessionId, clientTurnId]] },
  ]) {
    const fixture = streamFixture();
    const server = await createServer(t, { ...fixture, ...scenario.server });
    const response = await streamRequest(server.base, scenario.request);
    await assertStatus(response, scenario.status);
    assert.match(response.headers.get('content-type'), /^application\/json/);
    assert.deepEqual(await response.json(), { statusCode: scenario.status, message: scenario.message,
      ...(scenario.error ? { error: scenario.error } : {}) });
    assert.deepEqual(fixture.calls, { reserve: scenario.reserve ?? [], stt: [], coach: [], tts: [], complete: [], fail: [], diagnostics: [] });
    assert.deepEqual(server.calls.session, []);
    assert.deepEqual(server.calls.completed, []);
  }
});

test('stream disconnect after STT cannot cancel persistence; reconnect replay only returns the saved result', async (t) => {
  const coach = deferred();
  const disconnected = deferred();
  const reread = deferred();
  const fixture = streamFixture({ coachGate: coach.promise });
  const server = await createServer(t, { ...fixture, onStreamClose: disconnected.resolve,
    async listCompletedTurns(...args) {
      const turns = await fixture.listCompletedTurns(...args);
      reread.resolve();
      return turns;
    },
  });
  const abort = new AbortController();
  const deadline = AbortSignal.timeout(5000);
  const waitFor = (promise) => Promise.race([promise, new Promise((_, reject) => {
    if (deadline.aborted) reject(deadline.reason);
    else deadline.addEventListener('abort', () => reject(deadline.reason), { once: true });
  })]);
  try {
    const response = await streamRequest(server.base, { signal: AbortSignal.any([abort.signal, deadline]) });
    await assertStatus(response, 201);
    const events = readEvents(response);
    assert.deepEqual(await events.next(), { value: progress, done: false });
    abort.abort();
    await waitFor(disconnected.promise);
    await assert.rejects(events.next(), { name: 'AbortError' });
    assert.deepEqual(fixture.calls.complete, []);
  } finally {
    coach.resolve();
  }
  await waitFor(reread.promise);
  const replay = await streamRequest(server.base);
  assertStream(replay);
  assert.deepEqual(await collectEvents(replay), [{ type: 'result', result: expectedResult(assistantResponse, null) }]);
  assert.equal(fixture.calls.stt.length, 1);
  assert.equal(fixture.calls.coach.length, 1);
  assert.equal(fixture.calls.tts.length, 1);
  assert.equal(fixture.calls.complete.length, 1);
  assert.deepEqual(fixture.calls.fail, []);
  assert.deepEqual(fixture.calls.diagnostics, []);
});

test('stream terminal errors are sanitized and signal repeat only on confirmed failure', async (t) => {
  for (const options of [{ ttsFailure: true, failureConfirmed: true }, { ttsFailure: true }, { sessionFailure: true }]) {
    const fixture = streamFixture(options);
    const server = await createServer(t, { ...fixture, sessionFailure: options.sessionFailure });
    const response = await streamRequest(server.base);
    await assertStatus(response, 201);
    assertStream(response);
    assert.deepEqual(await collectEvents(response), [progress,
      { type: 'error', status: 503, ...(options.failureConfirmed ? { code: 'repeat_response' } : {}) }]);
    assert.equal(fixture.calls.complete.length, options.sessionFailure ? 1 : 0);
    assert.equal(fixture.calls.fail.length, options.sessionFailure ? 0 : 1);
    assert.deepEqual(fixture.calls.diagnostics, [[options.sessionFailure ? 'response_session' : 'tts',
      { code: 'unexpected_failure', component: 'turn', phase: 'orchestration' }]]);
    const [{ buffer, atCall }] = fixture.calls.stt;
    assert.deepEqual(buffer, Buffer.alloc(atCall.length));
  }
});

test('single-response stream completes assessment without conversational progress, coach or WAV', async (t) => {
  const fixture = streamFixture({ activity: { mode: 'single-response', aiRole: '', location: '' } });
  const server = await createServer(t, fixture);
  const response = await streamRequest(server.base);
  await assertStatus(response, 201);
  assertStream(response);
  assert.deepEqual(await collectEvents(response), [
    { type: 'result', result: expectedResult('Response submitted for assessment.', null) },
  ]);
  assert.deepEqual(fixture.calls.coach, []);
  assert.deepEqual(fixture.calls.tts, []);
  assert.equal(fixture.calls.complete.length, 1);
});
