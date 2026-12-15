const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const path = require('node:path');
const filename = path.resolve(__dirname, '../src/features/language-practice/first-speak-intent.ts');

test('first-Speak consent is short-lived, session-specific, consumed once, and not restored on reload', () => {
  let state = require(filename);
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  let time = 0;
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => time } });
  try {
    assert.equal(state.consumeFirstSpeakIntent('first', 1), false);
    let token = state.armFirstSpeakIntent('first');
    assert.equal(state.consumeFirstSpeakIntent('another', token), false);
    assert.equal(state.consumeFirstSpeakIntent('first', token + 1), false);
    assert.equal(state.consumeFirstSpeakIntent('first', token), true);
    assert.equal(state.consumeFirstSpeakIntent('first', token), false);
    token = state.armFirstSpeakIntent('first');
    time = 60000;
    assert.equal(state.consumeFirstSpeakIntent('first', token), false);
    token = state.armFirstSpeakIntent('first');
    delete require.cache[filename];
    state = require(filename);
    assert.equal(state.consumeFirstSpeakIntent('first', token), false);
  } finally { if (saved) Object.defineProperty(globalThis, 'performance', saved); }
});
