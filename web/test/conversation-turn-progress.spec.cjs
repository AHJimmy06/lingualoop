const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);

const { LanguagePracticeClient } = require('../src/features/language-practice/language-practice-client.ts');
const sessionId = '00000000-0000-4000-8000-000000000001';
const clientTurnId = '00000000-0000-4000-8000-000000000002';
const turnId = '00000000-0000-4000-8000-000000000003';
const now = '2026-10-31T00:00:00.000Z';
const session = { id: sessionId, status: 'ACTIVE', level: 'B1', topic: 'travel', difficulty: 'easy', durationMinutes: 5,
  startedAt: now, expiresAt: '2026-10-31T00:05:00.000Z', remainingMs: 250000, turnInProgress: false, turns: [] };
const turn = { id: turnId, clientTurnId, sequence: 1, status: 'COMPLETED', transcript: 'A café, please.', assistantResponse: 'Of course.',
  completedAt: now, audioBase64: 'UklGRg==', audioMimeType: 'audio/wav', session };
const progress = { type: 'transcript', turnId, clientTurnId, transcript: turn.transcript };
const audio = new Blob(['audio'], { type: 'audio/webm' });
const encoder = new TextEncoder();
const frame = value => encoder.encode(JSON.stringify(value) + '\n');
function connection() {
  let stream;
  const body = new ReadableStream({ start(writer) { stream = writer; } });
  const calls = [];
  const client = new LanguagePracticeClient({ async postLanguagePractice(url, data) {
    calls.push({ url, data });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
  } });
  return { client, stream, calls };
}

test('one multipart upload streams actual UTF-8 transcript before the completed reply and WAV', { timeout: 2000 }, async () => {
  const { client, stream, calls } = connection();
  const transcript = Promise.withResolvers();
  const result = client.submitTurn(sessionId, audio, clientTurnId, transcript.resolve);
  void result.catch(() => {});
  assert.equal(calls[0].url, `/api/language-practice/sessions/${sessionId}/turns/stream`);
  const bytes = frame(progress);
  const split = bytes.findIndex(byte => byte === 0xc3) + 1;
  stream.enqueue(bytes.slice(0, split));
  stream.enqueue(bytes.slice(split));
  assert.deepEqual(await transcript.promise, progress);
  const [{ url, data }] = calls;
  assert.equal(url, `/api/language-practice/sessions/${sessionId}/turns/stream`);
  assert.equal(data.get('clientTurnId'), clientTurnId);
  assert.equal(await data.get('audio').text(), 'audio');
  assert.equal(calls.length, 1);
  stream.enqueue(frame({ type: 'result', result: turn }));
  stream.close();
  assert.deepEqual(await result, turn);
});

test('unexpected transcript identity and a dropped stream cannot start a second upload', async () => {
  for (const unexpected of [true, false]) {
    const { client, stream, calls } = connection();
    const transcripts = [];
    const result = client.submitTurn(sessionId, audio, clientTurnId, value => transcripts.push(value));
    stream.enqueue(frame(unexpected ? { ...progress, clientTurnId: turnId } : progress));
    stream.close();
    await assert.rejects(result, { kind: 'invalid-response' });
    assert.deepEqual(transcripts, unexpected ? [] : [progress]);
    assert.equal(calls.length, 1);
  }
});

test('post-transcript error only asks for a repeat with the existing explicit 503 marker', async () => {
  const { client, stream, calls } = connection();
  const result = client.submitTurn(sessionId, audio, clientTurnId, () => {});
  stream.enqueue(frame(progress));
  stream.enqueue(frame({ type: 'error', status: 503, code: 'repeat_response' }));
  stream.close();
  await assert.rejects(result, { kind: 'repeat-response', status: 503 });
  assert.equal(calls.length, 1);
});
