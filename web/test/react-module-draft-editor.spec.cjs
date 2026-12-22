const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const ts = require('typescript');

require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: filename,
}).outputText, filename);
require.extensions['.css'] = module => { module.exports = {}; };
const { DraftActivityEditor } = require('../src/features/modules/DraftActivityEditor.tsx');
const activity = { id: 'activity-1', type: 'read-choose', prompt: 'Choose a greeting', passage: 'A greeting', options: ['Hello', 'Goodbye'], answers: ['Hello', 'Goodbye'], correctIndex: 0 };
const nodes = tree => !tree || typeof tree !== 'object' ? [] : [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)];
const text = tree => React.Children.toArray(tree?.props?.children).map(child => typeof child === 'object' ? text(child) : child).join('');
function harness(t, onSave = async () => {}, subject = activity) {
  const original = Object.fromEntries(['useState', 'useId', 'useEffect', 'useRef'].map(key => [key, React[key]]));
  const slots = []; let cursor = 0; const dirty = [];
  React.useState = initial => { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; };
  React.useRef = value => React.useState({ current: value })[0];
  React.useId = () => `editor-${cursor++}`;
  React.useEffect = effect => { cursor++; effect(); };
  t.after(() => Object.assign(React, original));
  const props = { activity: subject, disabled: false, onSave, onDirtyChange: value => dirty.push(value) };
  const render = () => { cursor = 0; return DraftActivityEditor(props); };
  const find = predicate => { const node = nodes(render()).find(predicate); assert.ok(node, 'expected rendered control'); return node; };
  const input = label => { const node = find(n => n.type === 'label' && text(n) === label); const control = find(n => n.props?.id === node.props.htmlFor); return { ...control, props: { ...control.props, onChange: event => { const result = control.props.onChange(event); render(); return result; } } }; };
  const button = label => find(n => n.type === 'button' && text(n).startsWith(label));
  return { input, button, dirty, content: () => text(render()), render };
}

test('dirty state persists through failed save, clears on success, and Discard restores original values', async t => {
  let rejectSave = true; const updates = [];
  const h = harness(t, async update => { updates.push(update); if (rejectSave) throw new Error('offline'); });
  h.input('Activity prompt').props.onChange({ currentTarget: { value: 'Pick a greeting' } });
  assert.equal(h.dirty.at(-1), true);
  await h.button('Save activity').props.onClick(); h.render();
  assert.equal(h.dirty.at(-1), true);
  assert.match(h.content(), /Your edits are still here; try again\./);
  assert.equal(h.input('Activity prompt').props.value, 'Pick a greeting');
  rejectSave = false;
  await h.button('Save activity').props.onClick(); h.render();
  assert.equal(h.dirty.at(-1), false);
  assert.equal(updates.at(-1).prompt, 'Pick a greeting');
  assert.match(h.content(), /Saved privately\./);

  h.input('Activity prompt').props.onChange({ currentTarget: { value: 'Temporary edit' } });
  assert.equal(h.dirty.at(-1), true);
  await h.button('Discard changes').props.onClick(); h.render();
  assert.equal(h.dirty.at(-1), false);
  assert.equal(h.input('Activity prompt').props.value, 'Pick a greeting');
});

test('illustration decode is latest-wins, blocks Save while pending, and respects discard', async t => {
  const original = { Image: global.Image, document: global.document, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const images = new Map();
  let drawn;
  global.Image = class {
    naturalWidth = 100; naturalHeight = 100;
    set src(filename) { this.filename = filename; images.set(filename, this); }
  };
  global.document = { createElement: () => ({
    getContext: () => ({ drawImage: image => { drawn = image.filename; } }),
    toDataURL: () => 'data:image/jpeg;base64,' + drawn,
  }) };
  URL.createObjectURL = file => file.name;
  URL.revokeObjectURL = () => {};
  t.after(() => { global.Image = original.Image; global.document = original.document; URL.createObjectURL = original.create; URL.revokeObjectURL = original.revoke; });
  const updates = [];
  const h = harness(t, async update => { updates.push(update); });
  const choose = name => h.input('Choose replacement image').props.onChange({ currentTarget: { files: [new File([name], name, { type: 'image/jpeg' })] } });
  const first = choose('first.jpg');
  assert.equal(h.dirty.at(-1), true);
  assert.equal(h.button('Save activity').props.disabled, true);
  const second = choose('second.jpg');
  images.get('second.jpg').onload();
  await second;
  images.get('first.jpg').onload();
  await first;
  await h.button('Save activity').props.onClick();
  assert.equal(updates.at(-1)?.imageDataUrl, 'data:image/jpeg;base64,second.jpg');
  const third = choose('third.jpg');
  h.button('Discard changes').props.onClick();
  images.get('third.jpg').onload();
  await third;
  h.render();
  assert.equal(h.dirty.at(-1), false);
  assert.doesNotMatch(h.content(), /Replacement preview/);
});

test('matching learner preview pairs pictures with answers in activity.answers order and edits labels', async t => {
  const matching = { id: 'match-1', type: 'match-pictures-words', prompt: 'Match each picture', pictures: [
    { id: 'p-apple', visual: { url: '/apple.jpg', alt: 'Apple' } },
    { id: 'p-book', visual: { url: '/book.jpg', alt: 'Book' } },
  ], words: ['Book', 'Apple'], answers: ['Apple', 'Book'] };
  const updates = [];
  const h = harness(t, async update => { updates.push(update); }, matching);
  const tree = h.render();
  const cards = nodes(tree).filter(node => node.props?.className === 'draft-editor__matching-card');
  assert.equal(cards.length, 2);
  const labels = cards.map(card => nodes(card).find(node => node.type === 'input')?.props.value);
  assert.deepEqual(labels, ['Apple', 'Book']);
  const images = cards.map(card => nodes(card).find(node => node.type?.name === 'ModuleActivityVisual')?.props.visual?.alt);
  assert.deepEqual(images, ['Apple', 'Book']);
  h.input('Correct word for picture 1').props.onChange({ currentTarget: { value: '' } });
  assert.equal(h.input('Correct word for picture 2').props.value, 'Book');
  assert.equal(h.button('Save activity').props.disabled, true);
  h.input('Correct word for picture 1').props.onChange({ currentTarget: { value: 'Green apple' } });

  const original = { Image: global.Image, document: global.document, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  global.Image = class {
    naturalWidth = 100; naturalHeight = 100;
    set src(_url) { this.onload(); }
  };
  global.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AA==' }) };
  URL.createObjectURL = () => 'blob:replacement';
  URL.revokeObjectURL = () => {};
  t.after(() => { global.Image = original.Image; global.document = original.document; URL.createObjectURL = original.create; URL.revokeObjectURL = original.revoke; });
  await h.input('Replace picture 2').props.onChange({ currentTarget: { files: [new File(['x'], 'book.jpg', { type: 'image/jpeg' })] } });
  assert.equal(nodes(h.render()).filter(node => node.type === 'img' && node.props.alt === 'Replacement for picture 2').length, 1);
  await h.button('Save activity').props.onClick();
  assert.deepEqual(updates[0].answers, ['Green apple', 'Book']);
  assert.equal(updates[0].imageTarget, 'picture-2');
});

test('sentence editing uses inline word tiles in correct order rather than shuffled learner tokens', async t => {
  const updates = [];
  const subject = { id: 'sentence-1', type: 'build-sentence', prompt: 'Order the words', tokens: [{ id: 'x', text: 'here' }, { id: 'y', text: 'I' }],
    visual: { url: '/scene.jpg', alt: 'Scene' }, answers: ['I', 'work', 'here'] };
  const h = harness(t, async update => { updates.push(update); }, subject);
  assert.equal(h.input('Word 1').props.value, 'I');
  assert.equal(h.input('Word 2').props.value, 'work');
  h.input('Word 2').props.onChange({ currentTarget: { value: 'live' } });
  h.input('Word 2').props.onKeyDown({ altKey: true, key: 'ArrowLeft', preventDefault() {} });
  assert.equal(h.input('Word 1').props.value, 'live');
  h.input('Word 1').props.onKeyDown({ altKey: true, key: 'ArrowRight', preventDefault() {} });
  await h.button('Save activity').props.onClick();
  assert.deepEqual(updates[0].answers, ['I', 'live', 'here']);
});

test('reading choices and passage are edited inline and saved as one draft update', async t => {
  const updates = [];
  const h = harness(t, async update => { updates.push(update); });
  h.input('Reading passage').props.onChange({ currentTarget: { value: 'She says goodbye.' } });
  h.input('Choice 2').props.onChange({ currentTarget: { value: 'Bye' } });
  const radio = nodes(h.render()).find(node => node.props?.type === 'radio' && node.props?.['aria-label'] === 'Mark choice 2 correct');
  radio.props.onChange();
  await h.button('Save activity').props.onClick();
  assert.deepEqual(updates[0].content, { passage: 'She says goodbye.' });
  assert.deepEqual(updates[0].answers, ['Hello', 'Bye']);
  assert.equal(updates[0].correctIndex, 1);
});

test('blank editing requires one placeholder and saves accepted answers in context', async t => {
  const updates = [];
  const h = harness(t, async update => { updates.push(update); },
    { id: 'blank-1', type: 'fill-blank', prompt: 'Complete the sentence', sentence: 'I live in ___.', answers: ['Rome'] });
  h.input('Sentence with a blank').props.onChange({ currentTarget: { value: 'I come from here.' } });
  assert.equal(h.button('Save activity').props.disabled, true);
  h.input('Sentence with a blank').props.onChange({ currentTarget: { value: 'I come from ___.' } });
  h.input('Accepted answer 1').props.onChange({ currentTarget: { value: 'Paris' } });
  await h.button('Save activity').props.onClick();
  assert.deepEqual(updates[0].content, { sentence: 'I come from ___.' });
  assert.deepEqual(updates[0].answers, ['Paris']);
});

test('listen editing saves transcript, statement and learner-style True or False choice', async t => {
  const updates = [];
  const h = harness(t, async update => { updates.push(update); },
    { id: 'listen-1', type: 'listen-decide', prompt: 'Listen and decide', readAloud: 'The dog runs.', statement: 'The dog runs.', answers: ['true'] });
  h.input('Audio transcript').props.onChange({ currentTarget: { value: 'The cat sleeps.' } });
  h.input('Statement learners evaluate').props.onChange({ currentTarget: { value: 'The cat runs.' } });
  h.button('False').props.onClick();
  await h.button('Save activity').props.onClick();
  assert.deepEqual(updates[0].content, { readAloud: 'The cat sleeps.', statement: 'The cat runs.' });
  assert.deepEqual(updates[0].answers, ['false']);
});
