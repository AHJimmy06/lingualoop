const ts = require('typescript');
const Module = require('node:module');
const path = require('node:path');
for (const extension of ['.ts', '.tsx']) require.extensions[extension] = (module, filename) => module._compile(ts.transpileModule(require('node:fs').readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: filename,
}).outputText, filename);
const resolve = Module._resolveFilename;
Module._resolveFilename = function(request, parent, isMain, options) { return resolve.call(this, request.startsWith('@/') ? path.join(__dirname, '../src', request.slice(2)) : request, parent, isMain, options); };
const test = require('node:test');
require.extensions['.css'] = () => {};
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const fs = require('node:fs');
const { Select } = require('@base-ui/react/select');
const { DefaultTopicTiles } = require('../src/features/language-practice/LanguagePracticeSetupView.tsx');
const { PracticeDetails } = require('../src/features/language-practice/PracticeCatalogue.tsx');
const options = { topics: ['travel', 'work', 'studies', 'everyday-conversation'].map(code => ({ code, label: code })), levels: ['A1'], durationsMinutes: [5] };
test('each topic can change its draft difficulty without opening details', () => {
  const drafted = [], opened = [];
  const props = { options, difficulty: 'medium', drafts: { work: 'hard' }, onDraftChange: (...args) => drafted.push(args), onSelect: (...args) => opened.push(args) };
  const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : React.isValidElement(tree) ? [tree, ...nodes(tree.props.children)] : [];
  const all = nodes(DefaultTopicTiles(props));
  const selects = all.filter(node => node.type === Select.Root);
  const buttons = all.filter(node => node.type === 'button');
  assert.equal(selects.length, 4);
  assert.equal(buttons.length, 4);
  assert.deepEqual(selects.map(node => node.props.value), ['medium', 'hard', 'medium', 'medium']);
  selects[0].props.onValueChange('easy');
  assert.deepEqual(drafted, [['travel', 'easy']]);
  assert.deepEqual(opened, []);
  const next = nodes(DefaultTopicTiles({ ...props, drafts: { ...props.drafts, travel: 'easy' } }));
  const trigger = {};
  next.find(node => node.type === 'button').props.onClick({ currentTarget: trigger });
  assert.deepEqual(opened, [['travel', 'easy', trigger]]);
  assert.equal(next.filter(node => node.type === Select.Root)[1].props.value, 'hard');
  const html = renderToStaticMarkup(React.createElement(DefaultTopicTiles, { ...props, disabled: true }));
  assert.equal((html.match(/<button[^>]* disabled=""/g) || []).length, 8);
});
test('catalogue details display recorded difficulty without inventing historical medium', () => {
  const practice = { id: 'draft', title: 'Theme', teacherName: 'Teacher', image: null, parameters: [], setup: { level: 'A1', durationMinutes: 5 } };
  for (const [difficulty, label] of [[null, 'Difficulty not recorded'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]) {
    const html = renderToStaticMarkup(React.createElement(PracticeDetails, { practice: { ...practice, setup: { ...practice.setup, difficulty } } }));
    assert.ok(html.includes(label));
  }
});
test('settings draft changes CEFR and time without controlling card difficulty', () => {
  const { PracticeSettingsDialog } = require('../src/features/language-practice/PracticeSettingsDialog.tsx');
  const original = React.useState;
  const states = []; let cursor = 0; let saved;
  React.useState = initial => {
    const at = cursor++;
    if (!(at in states)) states[at] = initial;
    return [states[at], value => { states[at] = value; }];
  };
  function nodes(tree) { return !tree || typeof tree !== 'object' ? [] : [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)]; }
  const value = { level: 'A1', durationMinutes: 5, difficulty: 'medium' };
  function render() { cursor = 0; return PracticeSettingsDialog({ options, value, onSave: draft => { saved = draft; } }); }
  try {
    let tree = render();
    tree.props.onOpenChange(true);
    tree = render();
    nodes(tree).filter(node => node.type === 'select')[0].props.onChange({ target: { value: 'B1' } });
    tree = render();
    nodes(tree).filter(node => node.type === 'select')[1].props.onChange({ target: { value: '10' } });
    tree = render();
    assert.deepEqual(nodes(tree).filter(node => node.type === 'select').map(node => node.props.value), ['B1', 10]);
    nodes(tree).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    assert.deepEqual(saved, { ...value, level: 'B1', durationMinutes: 10 });
    tree.props.onOpenChange(true);
    assert.deepEqual(nodes(render()).filter(node => node.type === 'select').map(node => node.props.value), ['A1', 5]);
    assert.doesNotMatch(fs.readFileSync(require.resolve('../src/features/language-practice/PracticeSettingsDialog.tsx'), 'utf8'), /Task difficulty/);
  } finally { React.useState = original; }
});
test('normalizing remote options preserves local difficulty and custom start never sends overrides', () => {
  const setup = fs.readFileSync(require.resolve('../src/features/language-practice/LanguagePracticeSetupView.tsx'), 'utf8');
  assert.match(setup, /setPreferences\(current => \(\{\s*\.\.\.current,/);
  assert.match(setup, /pending.current/);
  assert.match(setup, /claimStart=\{claimStart\}/);
  const catalogue = fs.readFileSync(require.resolve('../src/features/language-practice/PracticeCatalogue.tsx'), 'utf8');
  assert.equal((catalogue.match(/createCustomSession\(\{ practiceId: practice.id \}\)/g) || []).length, 2);
});
