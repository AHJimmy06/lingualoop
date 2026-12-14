const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PiperRuntimeHost } = require('../../dist/language-practice/piper-runtime.providers.js');

function harness() {
  const hosts = [];
  const runtime = new PiperRuntimeHost({ en: {}, es: {} }, config => {
    const host = {
      voice: config.voice, starts: 0, stops: 0, calls: [], stopped: false, canReplace: true,
      async start() { this.starts++; },
      async shutdown() { this.stops++; this.stopped = true; await this.cleanup; },
      async synthesize(text) {
        this.calls.push(text);
        if (this.fail) { this.stopped = true; throw Error('original synthetic failure'); }
        if (this.busy) throw Error('synthetic busy');
        return Buffer.from(text);
      },
    };
    hosts.push(host);
    return host;
  });
  const forVoice = voice => hosts.filter(host => host.voice === voice);
  return { runtime, forVoice };
}

test('failure replaces only the stopped voice after cleanup and never replays audio', async () => {
  const { runtime, forVoice } = harness();
  await runtime.start();
  const [old] = forVoice('en');
  let release;
  old.cleanup = new Promise(resolve => { release = resolve; });
  old.fail = true;
  await assert.rejects(runtime.getHost('en').synthesize('failed'), /original synthetic failure/);
  const next = runtime.getHost('en').synthesize('next');
  await Promise.resolve();
  assert.equal(forVoice('en').length, 1);
  release();
  assert.deepEqual(await next, Buffer.from('next'));
  const [, replacement] = forVoice('en');
  assert.deepEqual(old.calls, ['failed']);
  assert.deepEqual(replacement.calls, ['next']);
  assert.equal(replacement.starts, 1);
  assert.equal(forVoice('es').length, 1);
  await runtime.onApplicationShutdown();
  assert.equal(replacement.stops, 1);
});

test('busy voice is not replaced and shutdown prevents a pending replacement', async () => {
  const { runtime, forVoice } = harness();
  await runtime.start();
  const [voice] = forVoice('en');
  voice.busy = true;
  await assert.rejects(runtime.getHost('en').synthesize('busy'), /synthetic busy/);
  assert.equal(forVoice('en').length, 1);
  let release;
  voice.cleanup = new Promise(resolve => { release = resolve; });
  voice.fail = true;
  await assert.rejects(runtime.getHost('en').synthesize('failed'), /original synthetic failure/);
  const shutdown = runtime.onApplicationShutdown();
  release();
  await shutdown;
  await assert.rejects(runtime.getHost('en').synthesize('closed'), /stopped/);
  assert.equal(forVoice('en').length, 1);
  assert.deepEqual(voice.calls, ['busy', 'failed']);
});
