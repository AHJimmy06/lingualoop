const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: filename,
}).outputText, filename);
const { ActivityHelp } = require('../src/features/modules/ActivityHelp.tsx');

test('all six active activity types have labeled help, a dialog, and manual example controls', () => {
  const examples = [
    ['match-pictures-words', 'Match pictures and words', 'Select a word chip'],
    ['build-sentence', 'Build the sentence', 'word tiles'],
    ['fill-blank', 'Fill in the blank', 'missing word'],
    ['read-choose', 'Read and choose', 'select the best answer'],
    ['listen-decide', 'Listen and decide', 'Listen to the sentence'],
    ['look-write', 'Look and write', 'write what you see'],
  ];
  for (const [type, label, hint] of examples) {
    const html = renderToStaticMarkup(React.createElement(ActivityHelp, { type, label }));
    assert.ok(html.includes('aria-label="Help: ' + label + '"'));
    assert.match(html, /title="Help"/);
    assert.match(html, /<dialog[^>]*aria-labelledby=/);
    assert.ok(html.includes(hint));
    assert.match(html, /Next step/);
    assert.match(html, /Replay example/);
    assert.match(html, /prefers-reduced-motion: reduce/);
  }
});
