const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { MemoryRouter } = require('react-router-dom');
const ts = require('typescript');
for (const extension of ['.ts', '.tsx']) require.extensions[extension] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: filename }).outputText, filename);
const resolve = Module._resolveFilename;
Module._resolveFilename = function(request, parent, isMain, options) { return resolve.call(this, request.startsWith('@/') ? path.join(__dirname, '../src', request.slice(2)) : request, parent, isMain, options); };
const { TeacherPracticesView } = require('../src/features/teacher/TeacherPracticesView.tsx');
const { PracticeCardPreview } = require('../src/features/language-practice/PracticeCardPreview.tsx');
const { TeacherPracticesDialog } = require('../src/features/teacher/TeacherPracticesDialog.tsx');
const { LanguagePracticeClient } = require('../src/features/language-practice/language-practice-client.ts');

function nodes(tree) {
  return !tree || typeof tree !== 'object' || tree.props?.hidden ? [] : [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)];
}
function text(tree) { return React.Children.toArray(tree?.props?.children).map(child => typeof child === 'object' ? text(child) : child).join(''); }
function harness() {
  const original = Object.fromEntries(['useState', 'useRef', 'useMemo', 'useEffect'].map(key => [key, React[key]]));
  const states = []; const effects = []; let cursor = 0;
  React.useState = initial => {
    const at = cursor++;
    if (!(at in states)) states[at] = typeof initial === 'function' ? initial() : initial;
    return [states[at], value => { states[at] = typeof value === 'function' ? value(states[at]) : value; }];
  };
  React.useRef = initial => React.useState({ current: initial })[0];
  React.useMemo = factory => React.useState(factory)[0];
  React.useEffect = (fn, deps) => {
    const at = cursor++;
    if (!deps || !states[at] || deps.some((value, index) => !Object.is(value, states[at].deps[index]))) {
      const previous = states[at];
      states[at] = { deps };
      effects.push(() => { previous?.cleanup?.(); states[at].cleanup = fn(); });
    }
  };
  return {
    render() { cursor = 0; return TeacherPracticesView(); },
    flushEffects() { effects.splice(0).forEach(effect => effect()); },
    restore() { states.forEach(state => state?.cleanup?.()); Object.assign(React, original); },
  };
}
const find = (tree, predicate) => { const node = nodes(tree).find(predicate); assert.ok(node, 'expected rendered control'); return node; };
const control = (tree, type, props) => find(tree, node => node.type === type && Object.entries(props).every(([key, value]) => node.props[key] === value));
const action = (tree, name) => find(tree, node => node.props?.onClick && text(node) === name).props.onClick();
const submit = tree => control(tree, 'form', {}).props.onSubmit({ preventDefault() {} });
const change = (node, value) => node.props.onChange({ target: { value } });
const step = tree => find(tree, node => node.props?.['aria-current'] === 'step');
const preview = tree => find(tree, node => node.type === PracticeCardPreview);
const catalogue = tree => find(tree, node => node.type === TeacherPracticesDialog).props.catalogueVersion;

test('teacher starts at Theme & type with three steps, bounded controls, and no early Create action', () => {
  const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(TeacherPracticesView)));
  assert.match(html, /Creation steps/);
  assert.match(html, /aria-current="step"/);
  assert.match(html, /Conversation theme/);
  assert.doesNotMatch(html, />Topic<|>Title<|value="travel"|value="work"/);
  assert.equal((html.match(/type="radio"/g) || []).length, 2);
  assert.equal((html.match(/<select/g) || []).length, 3);
  for (const phrase of ['CEFR target level', 'Conversation duration', 'Task difficulty', 'not assessed proficiency', 'Cover image (optional)', '2 MiB', 'Conversational requirements', 'Continue']) assert.ok(html.includes(phrase), phrase);
  assert.match(html, /value="medium" selected=""/);
  assert.match(html, /type="file"[^>]*accept="image\/jpeg,image\/png,image\/webp"/);
  assert.doesNotMatch(html, /type="submit"[^>]*>Create practice/);
});

test('draft preview presents current fields without persisted IDs, session actions or a saved fallback cover', () => {
  const props = { title: '<script>Draft theme</script>', setup: { level: 'B2', durationMinutes: 15, difficulty: 'hard' }, requirements: ['Ask directions', '', 'Confirm the destination'] };
  let html = renderToStaticMarkup(React.createElement(PracticeCardPreview, props));
  for (const phrase of ['Student-facing preview', 'Not saved', 'Preview placeholder', '&lt;script&gt;Draft theme&lt;/script&gt;', 'B2', '15 minutes', 'Hard', 'Ask directions', 'Confirm the destination']) assert.ok(html.includes(phrase), phrase);
  assert.doesNotMatch(html, /<button|href=|<script>|<img/);
  html = renderToStaticMarkup(React.createElement(PracticeCardPreview, { ...props, title: 'Updated theme', setup: { level: 'C1', durationMinutes: 10, difficulty: 'easy' }, requirements: ['Updated requirement'], imageUrl: 'blob:local-cover' }));
  for (const phrase of ['Updated theme', 'C1', '10 minutes', 'Easy', 'Updated requirement', 'blob:local-cover']) assert.ok(html.includes(phrase), phrase);
  assert.doesNotMatch(html, /Preview placeholder|Ask directions|Draft theme/);
  html = renderToStaticMarkup(React.createElement(PracticeCardPreview, { title: '', setup: props.setup, requirements: [''] }));
  assert.match(html, /Your conversation theme/);
  assert.match(html, /Add requirements/);
});

test('forward validation, Back, mode changes and successful creation preserve the draft and exact request', async () => {
  const h = harness();
  const original = LanguagePracticeClient.prototype.createPractice;
  const calls = [];
  let finish;
  LanguagePracticeClient.prototype.createPractice = (...args) => { calls.push(args); return new Promise(resolve => { finish = resolve; }); };
  try {
    let tree = h.render();
    assert.match(text(step(tree)), /Theme & type/);
    await submit(tree);
    tree = h.render();
    assert.equal(text(control(tree, 'p', { role: 'alert' })), 'Enter a conversation theme.');
    assert.equal(control(tree, 'input', { maxLength: 120 }).props['aria-invalid'], true);
    change(control(tree, 'input', { maxLength: 120 }), '  Travel plans  ');
    await submit(h.render());
    tree = h.render();
    assert.match(text(step(tree)), /Context & settings/);
    change(control(tree, 'textarea', { maxLength: 500 }), 'Bad\u0000role');
    await submit(h.render());
    tree = h.render();
    assert.match(text(control(tree, 'p', { role: 'alert' })), /unsupported characters/);
    change(control(tree, 'textarea', { maxLength: 500 }), 'A friend on the walk');
    change(control(h.render(), 'textarea', { maxLength: 1000 }), 'A wooded park');
    change(control(h.render(), 'select', { value: 'A1' }), 'B2');
    change(control(h.render(), 'select', { value: 'medium' }), 'hard');
    change(control(h.render(), 'select', { value: 5 }), '15');
    await submit(h.render());
    tree = h.render();
    assert.match(text(step(tree)), /Requirements/);
    await submit(tree);
    tree = h.render();
    assert.match(text(control(tree, 'p', { role: 'alert' })), /Complete each requirement/);
    change(control(tree, 'textarea', { maxLength: 500 }), ' Ask directions ');
    action(h.render(), 'Back');
    tree = h.render();
    assert.equal(control(tree, 'textarea', { maxLength: 500 }).props.value, 'A friend on the walk');
    assert.equal(control(tree, 'select', { value: 'hard' }).props.value, 'hard');
    action(tree, 'Back');
    tree = h.render();
    assert.equal(control(tree, 'input', { maxLength: 120 }).props.value, '  Travel plans  ');
    control(tree, 'input', { value: 'single-response' }).props.onChange();
    await submit(h.render());
    tree = h.render();
    assert.equal(nodes(tree).filter(node => node.type === 'select').length, 2);
    assert.equal(nodes(tree).filter(node => node.type === 'textarea').length, 0);
    assert.match(text(tree), /No conversation timer/);
    assert.equal(nodes(tree).filter(node => node.type === PracticeCardPreview).length, 1);
    assert.equal(preview(tree).props.title, '  Travel plans  ');
    assert.deepEqual(preview(tree).props.setup, { level: 'B2', durationMinutes: 15, difficulty: 'hard' });
    await submit(tree);
    tree = h.render();
    assert.match(text(tree), /Response requirements \(1–20\)/);
    assert.equal(control(tree, 'textarea', { maxLength: 500 }).props.value, ' Ask directions ');
    assert.deepEqual(preview(tree).props.requirements, [' Ask directions ']);
    assert.deepEqual(calls, []);
    assert.equal(catalogue(tree), 0);
    const pending = submit(tree);
    await submit(tree);
    assert.equal(calls.length, 1);
    assert.match(text(h.render()), /Creating…/);
    assert.deepEqual(calls[0], [{ title: 'Travel plans', setup: { level: 'B2', durationMinutes: 15, difficulty: 'hard' }, activity: { mode: 'single-response', aiRole: 'A friend on the walk', location: 'A wooded park' }, parameters: [{ requirement: 'Ask directions' }] }, undefined]);
    finish(); await pending;
    tree = h.render();
    assert.match(text(step(tree)), /Theme & type/);
    assert.equal(control(tree, 'input', { maxLength: 120 }).props.value, '');
    assert.equal(control(tree, 'input', { value: 'conversation' }).props.checked, true);
    assert.deepEqual(preview(tree).props.requirements, ['']);
    assert.deepEqual(preview(tree).props.setup, { level: 'B2', durationMinutes: 15, difficulty: 'hard' });
    assert.equal(catalogue(tree), 1);
    assert.equal(text(control(tree, 'p', { role: 'status' })), 'Practice created and available to all students.');
  } finally { h.restore(); LanguagePracticeClient.prototype.createPractice = original; }
});

test('mobile preview opens and closes without remounting or submitting the draft', async () => {
  const h = harness();
  const originalWindow = global.window;
  global.window = { matchMedia: () => ({ matches: false }) };
  try {
    let tree = h.render();
    change(control(tree, 'input', { maxLength: 120 }), 'Unsaved lesson');
    tree = h.render();
    let open = false;
    const dialog = control(tree, 'dialog', {});
    dialog.props.ref.current = { get open() { return open; }, showModal() { open = true; }, close() { open = false; } };
    action(tree, 'Student preview');
    tree = h.render();
    assert.equal(open, true);
    assert.equal(nodes(tree).filter(node => node.type === PracticeCardPreview).length, 1);
    assert.equal(preview(tree).props.title, 'Unsaved lesson');
    assert.equal(preview(control(tree, 'dialog', {})).props.title, 'Unsaved lesson');
    action(tree, 'Close');
    control(tree, 'dialog', {}).props.onClose();
    tree = h.render();
    assert.equal(open, false);
    assert.equal(control(tree, 'input', { maxLength: 120 }).props.value, 'Unsaved lesson');
    assert.match(text(step(tree)), /Theme & type/);
    assert.equal(preview(tree).props.title, 'Unsaved lesson');
    assert.equal(catalogue(tree), 0);
  } finally { h.restore(); global.window = originalWindow; }
});

test('cover validation blocks invalid or pending images, revokes URLs, and sends the approved file on a retry', async () => {
  const h = harness();
  const original = { create: LanguagePracticeClient.prototype.createPractice, window: global.window, Image: global.Image, url: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const urls = [], revoked = [], decodes = [], calls = [];
  global.window = { matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }) };
  global.Image = class {
    decode() { return new Promise((resolve, reject) => decodes.push({ resolve, reject })); }
  };
  URL.createObjectURL = file => { urls.push(file); return `blob:cover-${urls.length}`; };
  URL.revokeObjectURL = url => { revoked.push(url); };
  LanguagePracticeClient.prototype.createPractice = async (...args) => {
    calls.push(args);
    if (calls.length === 1) throw new Error('unconfirmed');
  };
  const picker = tree => control(tree, 'input', { type: 'file' });
  const choose = (tree, file) => picker(tree).props.onChange({ target: { files: [file] } });
  try {
    let tree = h.render(); h.flushEffects();
    change(control(tree, 'input', { maxLength: 120 }), 'Café');
    await submit(h.render());
    tree = h.render();
    choose(tree, new File(['svg'], 'cover.svg', { type: 'image/svg+xml' }));
    await submit(h.render());
    tree = h.render();
    assert.match(text(control(tree, 'p', { role: 'alert' })), /Choose a JPEG, PNG or WebP/);
    assert.equal(picker(tree).props['aria-invalid'], true);
    assert.match(text(step(tree)), /Context & settings/);
    assert.deepEqual(urls, []);
    action(tree, 'Remove image');
    const broken = new File(['broken'], 'broken.png', { type: 'image/png' });
    choose(h.render(), broken);
    tree = h.render(); h.flushEffects();
    await submit(tree);
    assert.match(text(control(h.render(), 'p', { role: 'alert' })), /cover is still loading/);
    decodes[0].reject(); await Promise.resolve();
    tree = h.render(); h.flushEffects();
    assert.equal(text(control(tree, 'p', { role: 'alert' })), 'This image could not be displayed. Choose another image or remove it.');
    assert.deepEqual(revoked, ['blob:cover-1']);
    assert.equal(preview(tree).props.imageUrl, undefined);
    const approved = new File(['image'], 'cover.webp', { type: 'image/webp' });
    choose(tree, approved);
    h.render(); h.flushEffects(); decodes[1].resolve(); await Promise.resolve();
    tree = h.render();
    assert.equal(preview(tree).props.imageUrl, 'blob:cover-2');
    await submit(tree);
    tree = h.render();
    change(control(tree, 'textarea', { maxLength: 500 }), 'Order lunch');
    assert.deepEqual(calls, []);
    await submit(h.render());
    tree = h.render();
    assert.equal(text(control(tree, 'p', { role: 'alert' })), 'The practice was not confirmed. Try again.');
    assert.equal(catalogue(tree), 0);
    assert.equal(preview(tree).props.imageUrl, 'blob:cover-2');
    assert.match(text(step(tree)), /Requirements/);
    await submit(tree);
    tree = h.render(); h.flushEffects();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    assert.equal(calls[1][1], approved);
    assert.deepEqual(calls[1][0], { title: 'Café', setup: { level: 'A1', durationMinutes: 5, difficulty: 'medium' }, activity: { mode: 'conversation', aiRole: '', location: '' }, parameters: [{ requirement: 'Order lunch' }] });
    assert.equal(catalogue(tree), 1);
    assert.equal(preview(tree).props.imageUrl, undefined);
    assert.deepEqual(revoked, ['blob:cover-1', 'blob:cover-2']);
  } finally {
    h.restore();
    LanguagePracticeClient.prototype.createPractice = original.create;
    Object.assign(global, { window: original.window, Image: original.Image });
    Object.assign(URL, { createObjectURL: original.url, revokeObjectURL: original.revoke });
  }
});

function suggestionHarness() {
  const h = harness();
  const prototype = LanguagePracticeClient.prototype;
  const { suggestPracticeSetting, createPractice } = prototype;
  const { window, Image } = global;
  global.window = { matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }) };
  global.Image = class { async decode() {} };
  const requests = [], created = [];
  prototype.suggestPracticeSetting = (...args) => new Promise((resolve, reject) => requests.push({ args, resolve, reject }));
  prototype.createPractice = async (...args) => { created.push(args); };
  const location = () => control(h.render(), 'textarea', { maxLength: 1000 });
  const select = file => control(h.render(), 'input', { type: 'file' }).props.onChange({ target: { files: [file] } });
  const choose = async file => { select(file); h.render(); h.flushEffects(); await Promise.resolve(); };
  const click = name => action(h.render(), name);
  return {
    h, location, select, choose, click, requests, created,
    async start() {
      change(control(h.render(), 'input', { maxLength: 120 }), 'Café lesson');
      await submit(h.render());
    },
    restore() {
      h.restore();
      Object.assign(global, { window, Image });
      Object.assign(prototype, { suggestPracticeSetting, createPractice });
    },
  };
}

const suggest = 'Suggest setting from imageOpenAI';
const suggested = 'You’re at the counter of a café, ready to order.';
const imageFile = name => new File(['image'], name, { type: 'image/png' });

test('only an explicit click submits a decoded cover; review, dismissal and acceptance leave editing in teacher control', async () => {
  const s = suggestionHarness();
  try {
    await s.start();
    assert.ok(text(s.h.render()).indexOf('Cover image (optional)') < text(s.h.render()).indexOf('Where are we?'));
    const cover = imageFile('cafe.png');
    s.select(cover);
    assert.equal(nodes(s.h.render()).some(node => node.props.onClick && !node.props.disabled && text(node) === suggest), false);
    assert.equal(s.requests.length, 0);
    s.h.render(); s.h.flushEffects(); await Promise.resolve();
    const tree = s.h.render();
    const trigger = find(tree, node => node.props.onClick && text(node) === suggest);
    assert.equal(trigger.props.type, 'button');
    assert.equal(trigger.props['aria-description'], 'Sends this image to OpenAI only when activated.');
    assert.equal(s.requests.length, 0);
    const request = trigger.props.onClick();
    await trigger.props.onClick();
    assert.deepEqual(s.requests.map(item => item.args), [[cover]]);
    assert.equal(text(control(s.h.render(), 'p', { role: 'status' })), 'Suggesting a setting…');
    change(s.location(), 'My original setting');
    s.requests[0].resolve(suggested);
    await request;
    assert.match(text(s.h.render()), /You’re at the counter of a café, ready to order\./);
    assert.equal(s.location().props.value, 'My original setting');
    s.click('Dismiss suggestion');
    assert.doesNotMatch(text(s.h.render()), /ready to order/);
    assert.equal(s.location().props.value, 'My original setting');
    const retry = s.click(suggest);
    s.requests[1].resolve(suggested);
    await retry;
    s.click('Replace setting with suggestion');
    assert.equal(s.location().props.value, suggested);
    change(s.location(), 'My edited setting');
    assert.equal(s.location().props.value, 'My edited setting');
    assert.equal(s.created.length, 0);
  } finally { s.restore(); }
});

test('replacing/removing a cover or leaving step two invalidates pending suggestions without another upload', async () => {
  const s = suggestionHarness();
  try {
    await s.start();
    change(s.location(), 'Keep this setting');
    await s.choose(imageFile('first.png'));
    const first = s.click(suggest);
    const replacement = imageFile('replacement.png');
    await s.choose(replacement);
    const second = s.click(suggest);
    s.requests[0].resolve('Stale replacement');
    await first;
    assert.match(text(s.h.render()), /Suggesting a setting/);
    assert.doesNotMatch(text(s.h.render()), /Stale replacement/);
    s.click('Remove image');
    s.requests[1].reject(new Error('stale removal'));
    await second;
    assert.equal(nodes(s.h.render()).some(node => node.props.role === 'alert'), false);
    await s.choose(replacement);
    const third = s.click(suggest);
    s.click('Back');
    control(s.h.render(), 'input', { value: 'single-response' }).props.onChange();
    s.requests[2].resolve('Stale mode');
    await third;
    await submit(s.h.render());
    assert.doesNotMatch(text(s.h.render()), /Suggest setting from image|Stale mode|Where are we/);
    assert.ok(control(s.h.render(), 'input', { type: 'file' }));
    s.click('Back');
    control(s.h.render(), 'input', { value: 'conversation' }).props.onChange();
    await submit(s.h.render());
    assert.equal(s.location().props.value, 'Keep this setting');
    assert.deepEqual(s.requests.map(item => item.args[0].name), ['first.png', 'replacement.png', 'replacement.png']);
    const fourth = s.click(suggest);
    await submit(s.h.render());
    assert.match(text(step(s.h.render())), /Requirements/);
    change(control(s.h.render(), 'textarea', { maxLength: 500 }), 'Order lunch');
    await submit(s.h.render());
    assert.equal(s.created[0][0].activity.location, 'Keep this setting');
    assert.equal(s.created[0][1], replacement);
    s.requests[3].resolve('Stale after creation');
    await fourth;
    await s.start();
    assert.equal(s.location().props.value, '');
    assert.doesNotMatch(text(s.h.render()), /Stale after creation/);
    assert.equal(s.requests.length, 4);
  } finally { s.restore(); }
});

test('failed analysis is announced and does not block manual entry or Continue', async () => {
  const s = suggestionHarness();
  try {
    await s.start();
    await s.choose(imageFile('cafe.png'));
    const pending = s.click(suggest);
    s.requests[0].reject(new Error('provider unavailable'));
    await pending;
    assert.equal(text(control(s.h.render(), 'p', { role: 'alert' })), 'Could not suggest a setting. Try again or enter one yourself.');
    assert.equal(s.location().props.value, '');
    change(s.location(), 'A different café');
    await submit(s.h.render());
    assert.match(text(step(s.h.render())), /Requirements/);
    assert.equal(s.requests.length, 1);
  } finally { s.restore(); }
});

test('form source retains pending submission guard, error feedback, local preview cleanup and removal', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/features/teacher/TeacherPracticesView.tsx'), 'utf8');
  assert.match(source, /pending.current/);
  assert.match(source, /client.createPractice\(input, image/);
  assert.match(source, /validatePracticeImage/);
  assert.match(source, /URL.createObjectURL/); assert.match(source, /URL.revokeObjectURL/);
  assert.match(source, /Remove image/); assert.match(source, /role="alert"/);
  assert.match(source, /disabled=\{busy\}/);
});


test('teacher workspace uses the available width and groups cover actions with a compact provider disclosure', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/features/teacher/TeacherPracticesView.tsx'), 'utf8');
  assert.doesNotMatch(source, /max-w-6xl|Shown to the student during the activity; not analysed|For a setting suggestion, the cover image is sent/);
  assert.match(source, /aria-label="Cover image actions"[\s\S]*?variant="default"[\s\S]*?Suggest setting from image[\s\S]*?OpenAI[\s\S]*?variant="destructive"[\s\S]*?Remove image[\s\S]*?<\/div>/);
});
