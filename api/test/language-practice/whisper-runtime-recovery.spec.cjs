const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const { resolve } = require('node:path');
const { setImmediate: nextTick } = require('node:timers/promises');
const { test } = require('node:test');
const { loadPracticeRuntimeConfiguration, PracticeRuntimeHost } = require('../../dist/language-practice/practice-runtime.providers.js');
const { getSttDiagnostic } = require('../../dist/language-practice/fastconformer-host.js');

const unavailable = ['nemo_request_process', 'Local Whisper STT service is unavailable'];
const stopped = ['host_stopped', 'FastConformer host is stopped or closed'];
const ready = () => Response.json({ ready: true, model: 'base.en' });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const untilAbort = (signal) => new Promise((_, reject) => {
  if (signal.aborted) reject(signal.reason);
  else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});

function assertDiagnostic(error, [code, message]) {
  assert.equal(getSttDiagnostic(error)?.code, code);
  assert.equal(error.message, message);
}

function rejectsAs(promise, diagnostic) {
  return assert.rejects(promise, (error) => {
    assertDiagnostic(error, diagnostic);
    return true;
  });
}

function harness(t, startMode = 'managed') {
  const serverUrl = startMode === 'managed' ? 'http://127.0.0.1:8080' : 'http://stt:8080';
  const configuration = loadPracticeRuntimeConfiguration({
    LINGUALOOP_STT_ENABLED: 'true', LINGUALOOP_STT_START_MODE: startMode, LINGUALOOP_STT_SERVER_URL: serverUrl,
    LINGUALOOP_STT_PYTHON: resolve('fake-python'), LANGUAGE_PRACTICE_FFMPEG_PATH: resolve('fake-ffmpeg'),
  });
  assert.ok(configuration);
  const children = [], launches = [], kills = [], uploads = [], probes = [];
  const fake = {
    children, launches, kills, uploads, probes,
    onRead: (path) => Buffer.from(path),
    onProbe: ready,
    onPost: () => Response.json({ text: '  hello  ' }),
  };
  t.mock.method(childProcess, 'spawn', (executable, args, options) => {
    launches.push({ executable, args, options });
    assert.ok(children.every((child) => child.exitCode !== null || child.signalCode !== null));
    const child = Object.assign(new EventEmitter(), {
      pid: 100 + children.length, exitCode: null, signalCode: null,
      kill(signal) { kills.push([this.pid, signal]); },
      exit(code, signal = null) {
        this.exitCode = code;
        this.signalCode = signal;
        this.emit('exit', code, signal);
      },
    });
    children.push(child);
    return child;
  });
  t.mock.method(process, 'kill', (pid, signal) => { kills.push([-pid, signal]); });
  t.mock.method(fs, 'readFile', async (path) => fake.onRead(path));
  t.mock.method(global, 'fetch', async (url, init) => {
    if (url === `${serverUrl}/ready`) {
      probes.push(children.at(-1)?.pid);
      return fake.onProbe(init.signal);
    }
    assert.equal(url, `${serverUrl}/v1/audio/transcriptions`);
    assert.equal(init.method, 'POST');
    assert.equal(init.body.get('model'), 'base.en');
    assert.equal(init.body.get('language'), 'en');
    assert.equal(init.body.get('response_format'), 'json');
    const audio = init.body.get('file');
    assert.equal(audio.name, 'audio.wav');
    assert.equal(audio.type, 'audio/wav');
    const path = await audio.text();
    uploads.push(path);
    return fake.onPost(init.signal);
  });
  const runtime = new PracticeRuntimeHost(configuration);
  const host = runtime.getHost();
  t.after(() => runtime.onApplicationShutdown());
  return { ...fake, fake, runtime, send: (name) => host.transcribe(resolve(name)) };
}

test('concurrent fresh turns fail fast during one background warm-up and are never replayed', async (t) => {
  const { runtime, send, fake, children, launches, uploads, probes } = harness(t);
  await runtime.start();
  fake.onPost = () => {
    children[0].exit(null, 'SIGKILL');
    throw new Error('private transport detail');
  };
  await rejectsAs(send('failed'), unavailable);
  assert.deepEqual(uploads, [resolve('failed')]);
  assert.equal(children.length, 1);

  const warming = deferred();
  fake.onProbe = () => warming.promise;
  fake.onPost = () => Response.json({ text: 'replacement' });
  const settled = [];
  for (const name of ['warming-a', 'warming-b']) {
    void send(name).then((value) => settled.push({ value }), (error) => settled.push({ error }));
  }
  await nextTick();
  assert.equal(children.length, 2);
  assert.deepEqual(launches[1], launches[0]);
  assert.deepEqual(launches[1].args.slice(1), [
    '--host', '127.0.0.1', '--port', '8080', '--model', 'base.en', '--compute-type', 'int8', '--cpu-threads', '4',
  ]);
  assert.deepEqual(probes, [100, 101]);
  assert.deepEqual(uploads, [resolve('failed')]);
  assert.equal(settled.length, 2, 'fresh turns must settle while readiness is still pending');
  for (const { error } of settled) assertDiagnostic(error, unavailable);
  warming.resolve(ready());
  await nextTick();
  assert.deepEqual(uploads, [resolve('failed')]);
  assert.equal(await send('after-ready'), 'replacement');
  assert.equal(children.length, 2);
  assert.deepEqual(uploads, ['failed', 'after-ready'].map((name) => resolve(name)));
});

test('a turn that loses its worker before upload is not sent to the replacement', async (t) => {
  const { runtime, send, fake, children, uploads } = harness(t);
  await runtime.start();
  const reading = deferred();
  fake.onRead = () => reading.promise;
  const rejection = rejectsAs(send('lost-during-read'), unavailable);
  children[0].exit(1);
  reading.resolve(Buffer.from('lost'));
  await rejection;
  assert.deepEqual(uploads, []);
  assert.equal(children.length, 1);
  fake.onRead = (path) => Buffer.from(path);
  await rejectsAs(send('starts-warm-up'), unavailable);
  await nextTick();
  assert.equal(await send('after-ready'), 'hello');
  assert.equal(children.length, 2);
  assert.deepEqual(uploads, [resolve('after-ready')]);
});

test('a replacement readiness timeout does not send audio or duplicate a live worker', async (t) => {
  const { runtime, send, fake, children, probes, uploads } = harness(t);
  await runtime.start();
  children[0].exit(1);
  const initialTime = Date.now();
  let time = initialTime;
  t.mock.method(Date, 'now', () => time);
  fake.onProbe = () => {
    time = initialTime + 6 * 60_000;
    return Response.json({ ready: false }, { status: 503 });
  };
  await rejectsAs(send('not-ready'), unavailable);
  await nextTick();
  assert.equal(children.length, 2);
  assert.deepEqual(probes, [100, 101]);
  assert.deepEqual(uploads, []);
  fake.onProbe = ready;
  await rejectsAs(send('probe-again'), unavailable);
  await nextTick();
  assert.equal(await send('ready-later'), 'hello');
  assert.equal(children.length, 2);
  assert.deepEqual(probes, [100, 101, 101]);
  assert.deepEqual(uploads, [resolve('ready-later')]);
});

test('a replacement that exits during readiness is not retried within that turn', async (t) => {
  const { runtime, send, fake, children, uploads } = harness(t);
  await runtime.start();
  children[0].exit(1);
  fake.onProbe = () => {
    children[1].exit(null, 'SIGTERM');
    return ready(); // A late positive readiness response cannot revive the child.
  };
  await rejectsAs(send('died-warming'), unavailable);
  await nextTick();
  assert.deepEqual(uploads, []);
  assert.equal(children.length, 2);
  fake.onProbe = ready;
  await rejectsAs(send('starts-retry'), unavailable);
  await nextTick();
  assert.equal(await send('after-ready'), 'hello');
  assert.equal(children.length, 3);
  assert.deepEqual(uploads, [resolve('after-ready')]);
});

test('shutdown after exit prevents both a cached host and start from spawning', async (t) => {
  const { runtime, send, children, kills, uploads } = harness(t);
  await runtime.start();
  children[0].exit(null, 'SIGTERM');
  await runtime.onApplicationShutdown();
  await rejectsAs(send('closed'), stopped);
  await assert.rejects(runtime.start(), { message: 'Local STT startup cancelled' });
  assert.equal(children.length, 1);
  assert.deepEqual(kills, []);
  assert.deepEqual(uploads, []);
});

test('shutdown cancels a background replacement after its triggering turn has already failed', async (t) => {
  const { runtime, send, fake, children, kills, uploads } = harness(t);
  await runtime.start();
  children[0].exit(1);
  let probeSignal;
  fake.onProbe = (signal) => { probeSignal = signal; return untilAbort(signal); };
  let settled;
  void send('triggers-warm-up').then((value) => { settled = { value }; }, (error) => { settled = { error }; });
  await nextTick();
  assert.equal(children.length, 2);
  assert.ok(probeSignal && !probeSignal.aborted);
  assert.ok(settled, 'the triggering turn cannot wait until shutdown');
  assertDiagnostic(settled.error, unavailable);
  await runtime.onApplicationShutdown();
  assert.ok(probeSignal.aborted);
  await rejectsAs(send('after-shutdown'), stopped);
  await nextTick();
  assert.equal(children.length, 2);
  assert.deepEqual(kills, [[101, 'SIGTERM']]);
  assert.deepEqual(uploads, []);
});

test('healthy managed path stays warm through a request timeout, a child error without exit, and quiet input', async (t) => {
  const { runtime, send, fake, children, probes, uploads } = harness(t);
  await runtime.start();
  assert.equal(await send('healthy'), 'hello');
  let timeoutArmed = false;
  const setTimer = global.setTimeout;
  t.mock.method(global, 'setTimeout', (callback, ms, ...args) => {
    if (ms === 900_000) { timeoutArmed = true; return setTimer(callback, 0, ...args); }
    return setTimer(callback, ms, ...args);
  });
  fake.onPost = untilAbort;
  await rejectsAs(send('timeout'), unavailable);
  assert.ok(timeoutArmed);
  children[0].emit('error', new Error('child error without evidence of exit'));
  fake.onPost = () => Response.json({ text: '  ' });
  await rejectsAs(send('quiet'), ['nemo_no_speech', 'No speech was recognized.']);
  fake.onPost = () => Response.json({ text: '  back  ' });
  assert.equal(await send('healthy-again'), 'back');
  assert.equal(children.length, 1);
  assert.deepEqual(probes, [100]);
  assert.deepEqual(uploads, ['healthy', 'timeout', 'quiet', 'healthy-again'].map((name) => resolve(name)));
});

test('external outage stays a fixed diagnostic without local ownership or replay', async (t) => {
  const { runtime, send, fake, children, kills, uploads, probes } = harness(t, 'external');
  await runtime.start();
  fake.onPost = () => { throw new Error('private external transport detail'); };
  await rejectsAs(send('external-failed'), unavailable);
  fake.onPost = () => Response.json({ text: 'external' });
  assert.equal(await send('external-fresh'), 'external');
  await runtime.onApplicationShutdown();
  assert.deepEqual(probes, [undefined]);
  assert.deepEqual(uploads, ['external-failed', 'external-fresh'].map((name) => resolve(name)));
  assert.deepEqual(children, []);
  assert.deepEqual(kills, []);
});
