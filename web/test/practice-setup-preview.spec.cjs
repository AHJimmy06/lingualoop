const test = require('node:test');
require.extensions['.css'] = () => {};
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
for (const extension of ['.ts', '.tsx']) require.extensions[extension] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: filename,
}).outputText, filename);
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) request = path.join(__dirname, '../src', request.slice(2));
  return originalResolve.call(this, request, parent, isMain, options);
};
const { getPracticeScene } = require('../src/features/language-practice/PracticeScene.tsx');
const { Select } = require('@base-ui/react/select');
const { DefaultTopicTiles } = require('../src/features/language-practice/LanguagePracticeSetupView.tsx');
const setupSource = fs.readFileSync(path.join(__dirname, '../src/features/language-practice/LanguagePracticeSetupView.tsx'), 'utf8');
const settingsSource = fs.readFileSync(path.join(__dirname, '../src/features/language-practice/PracticeSettingsDialog.tsx'), 'utf8');
const topics = ['travel', 'work', 'studies', 'everyday-conversation'];
const options = { topics: topics.map(code => ({ code, label: code })), levels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], durationsMinutes: [5, 10, 15] };
test('each base topic has one image, one difficulty selector and a separate details action', () => {
  assert.equal(new Set(topics.map(topic => getPracticeScene(topic).image)).size, 4);
  assert.equal(getPracticeScene('unknown').image, getPracticeScene('everyday-conversation').image);
  const props = { options, difficulty: 'medium', drafts: { travel: 'hard' }, onDraftChange() {}, onSelect() {} };
  const markup = renderToStaticMarkup(React.createElement(DefaultTopicTiles, props));
  for (const topic of topics) assert.ok(markup.includes(getPracticeScene(topic).image));
  assert.equal((markup.match(/role="combobox"/g) ?? []).length, 4);
  assert.equal((markup.match(/<button/g) ?? []).length, 8);
  assert.equal((markup.match(/alt=""/g) ?? []).length, 4);
  assert.equal((markup.match(/<article/g) ?? []).length, 4);
  assert.match(markup, />Hard<\/span>/);
  const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : React.isValidElement(tree) ? [tree, ...nodes(tree.props.children)] : [];
  const tree = nodes(DefaultTopicTiles(props));
  const menus = tree.filter(node => node.type === Select.Popup);
  assert.equal(menus.length, 4);
  assert.ok(menus.every(node => /data-starting-style:opacity-0/.test(node.props.className)
    && /data-ending-style:opacity-0/.test(node.props.className) && /motion-reduce:transition-none/.test(node.props.className)));
  const items = tree.filter(node => node.type === Select.Item);
  assert.equal(items.length, 12);
  assert.ok(items.every(node => /data-selected:bg-primary/.test(node.props.className)));
  assert.match(markup, /sm:min-h-52/);
  assert.match(markup, /focus-visible:ring/);
  assert.match(markup, /backdrop-blur-sm/);
  assert.match(markup, /motion-reduce:transition-none/);
  assert.doesNotMatch(markup, /CEFR|(?:src|href)="https?:/);
  assert.match(setupSource, /aria-labelledby="base-practice-title"[\s\S]*?grid-cols-1 gap-4 lg:grid-cols-2[\s\S]*?<DefaultTopicTiles[\s\S]*?<\/section>\}\s*<section[^>]+aria-labelledby="teacher-practice-title"[\s\S]*?<PracticeCatalogue/);
  assert.doesNotMatch(setupSource, /auto-fill|auto-fit|sm:grid-cols-2/);
});
test('settings are adjacent to logout, use a keyboard modal and apply only to defaults', () => {
  assert.match(setupSource, /<PracticeSettingsDialog[^>]*\/>.*<Button/);
  assert.match(setupSource, /practice-difficulty-trigger/);
  assert.match(setupSource, /<Dialog\.Popup style=\{detailsOrigin\} className="practice-details-motion /);
  assert.match(fs.readFileSync(path.join(__dirname, '../src/features/language-practice/PracticeCatalogue.tsx'), 'utf8'), /<Dialog\.Popup style=\{detailsOrigin\} className="practice-details-motion /);
  assert.match(settingsSource, /Dialog\.Trigger/);
  assert.match(settingsSource, /Dialog\.Popup/);
  assert.match(settingsSource, /Dialog\.Close/);
  assert.match(settingsSource, /aria-label="Default practice settings"/);
  assert.match(settingsSource, /role="tooltip"/);
  assert.match(settingsSource, /group-focus-within:opacity-100/);
  assert.match(settingsSource, /default activities only/);
  assert.equal((settingsSource.match(/<select/g) || []).length, 2, 'settings should expose CEFR and duration only');
  assert.doesNotMatch(settingsSource, /Task difficulty|LANGUAGE_PRACTICE_DIFFICULTIES/);
  assert.match(setupSource, /Choose a conversation or a teacher-created practice/);
  assert.doesNotMatch(setupSource, /Choose the same activity at Easy, Medium or Hard/);
  assert.match(setupSource, /CEFR \{preferences\.level\} · \{preferences\.durationMinutes\} minutes<\/p>/);
  assert.match(setupSource, /navigate\('\/language-practice\/ready', \{ state: \{ \.\.\.preferences, topic \}/);
  const catalogue = fs.readFileSync(path.join(__dirname, '../src/features/language-practice/PracticeCatalogue.tsx'), 'utf8');
  assert.doesNotMatch(catalogue, /Teacher-created practices|Select a practice to review/);
  assert.match(catalogue, /<Dialog\.Root open=\{open\}/);
  assert.match(catalogue, /fixed settings and conversation requirements/);
  assert.match(catalogue, /createCustomSession\(\{ practiceId: practice\.id \}\)/);
  assert.doesNotMatch(catalogue, /readPreferences|savePreferences/);
  assert.match(setupSource, /setPracticeDetailsOpen\(true\)/);
  assert.match(setupSource, /<Dialog\.Title className="text-xl font-semibold">Practice details/);
  assert.match(setupSource, /<Button className="mt-4 w-full" size="lg"[\s\S]*>Start practice<\/Button>/);
  assert.doesNotMatch(setupSource, /Selected:.*Start practice/);
});

test('successful default preferences are silent and a storage failure still warns', () => {
  assert.doesNotMatch(setupSource, /Default practice settings saved/);
  assert.match(setupSource, /savePreferences\(ownerId, value\)/);
  assert.match(setupSource, /Browser storage is unavailable/);
});

test('reduced-motion practice interactions retain opacity feedback without travel', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/index.css'), 'utf8');
  const reduced = css.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(reduced);
  for (const selector of ['.practice-details-motion', '.practice-difficulty-menu', '.practice-difficulty-trigger::after']) assert.ok(reduced.includes(selector));
  assert.match(reduced, /transition: opacity 120ms/);
  assert.doesNotMatch(reduced, /transition:[^;]*(?:transform|scale|translate)/);
});
