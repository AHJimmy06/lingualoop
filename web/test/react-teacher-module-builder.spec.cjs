const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

require.extensions['.tsx'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }, fileName: filename,
}).outputText, filename);
require.extensions['.css'] = () => {};
const { TeacherModuleBuilder } = require('../src/features/modules/TeacherModuleBuilder.tsx');

const never = () => { assert.fail('unexpected callback'); };
const defaults = { inspect: never, generate: never, publish: never };
const docx = name => new File(['private source body'], name);
const inspection = { title: 'Unit 5', sections: [{ id: '5.1', title: 'Close friends' }, { id: '5.2', title: 'Vacation experiences' }] };
const draft = { id: 'module-42', title: 'Generated Unit 5', sections: [{ id: '5.2', title: 'Generated vacation practice', counts: { 'look-write': 1 } }] };
const labels = ['Match pictures and words', 'Build the sentence', 'Fill in the blank', 'Read and choose', 'Listen and decide', 'Look and write'];
const defer = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const nodes = tree => !tree || typeof tree !== 'object' || tree.props?.hidden ? [] : [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)];
const text = tree => React.Children.toArray(tree?.props?.children).map(child => typeof child === 'object' ? text(child) : child).join('');

// Same render/handler pattern as the existing React teacher view tests; no browser or network dependency.
function harness(t, callbacks) {
  const original = Object.fromEntries(['useState', 'useRef', 'useId', 'useEffect'].map(key => [key, React[key]]));
  const slots = []; let cursor = 0; let changed = 0;
  React.useState = initial => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
    return [slots[index], value => {
      const next = typeof value === 'function' ? value(slots[index]) : value;
      if (!Object.is(slots[index], next)) changed++;
      slots[index] = next;
    }];
  };
  React.useRef = initial => React.useState({ current: initial })[0];
  React.useId = () => React.useState(() => `builder-${cursor}`)[0];
  React.useEffect = effect => { const index = cursor++; if (!(index in slots)) slots[index] = { cleanup: effect() }; };
  t.after(() => { slots.forEach(slot => slot?.cleanup?.()); Object.assign(React, original); });
  const props = { ...defaults, ...callbacks };
  const render = () => { cursor = 0; return TeacherModuleBuilder(props); };
  const all = predicate => nodes(render()).filter(predicate);
  const find = predicate => { const [node] = all(predicate); assert.ok(node, 'expected rendered control'); return node; };
  const button = name => find(node => node.type === 'button' && text(node).startsWith(name));
  const click = name => {
    if ((name === 'Generate draft' || name === 'Add activities to draft') && all(node => node.type === 'button' && text(node) === 'Save section').length) button('Save section').props.onClick();
    const node = button(name); assert.equal(Boolean(node.props.disabled), false); return node.props.onClick();
  };
  const count = name => {
    if (!all(node => node.type === 'input' && node.props.id?.includes('-dialog-')).length) click('5.1');
    const label = find(node => node.type === 'label' && text(node) === name);
    return find(node => node.type === 'input' && node.props.id === label.props.htmlFor);
  };
  return {
    all, button, click, count, content: () => text(render()), changed: () => changed,
    choose: file => find(node => node.type === 'input' && node.props.type === 'file').props.onChange({ currentTarget: { files: [file], value: file.name } }),
    change: (name, value) => count(name).props.onChange({ currentTarget: { value } }),
  };
}

test('initial render shows only Source and keeps unopened wizard steps disabled', () => {
  const html = renderToStaticMarkup(React.createElement(TeacherModuleBuilder, defaults));
  assert.match(html, /<h1[^>]*>Module Builder<\/h1>/);
  assert.match(html, /Content type: <strong>Module<\/strong>/);
  assert.match(html, /<label[^>]*>DOCX module source<\/label>/);
  assert.match(html, /type="file"[^>]*accept="\.docx"/);
  assert.match(html, /aria-current="step"/);
  assert.match(html, /disabled=""[^>]*>Continue to plan<\/button>/);
  assert.doesNotMatch(html, /Unit 5|example source|>Publish module<|>Generate draft<|<table/);
});

test('DOCX preview supports separate text corrections and counts and sends a plan only on Generate', async t => {
  const calls = [], file = docx('unit-5.DOCX');
  const check = defer(), generation = defer();
  const h = harness(t, {
    inspect: (...args) => { calls.push(['inspect', ...args]); return check.promise; },
    generate: (...args) => { calls.push(['generate', ...args]); return generation.promise; },
  });
  await h.choose(docx('invalid.txt'));
  assert.deepEqual(calls, []);
  assert.equal(text(h.all(node => node.props.role === 'alert')[0]), 'Choose a .docx file.');
  const pending = h.choose(file);
  assert.deepEqual(calls, [['inspect', file]]);
  assert.match(h.content(), /Inspecting DOCX…/);
  assert.equal(h.button('Continue to plan').props.disabled, true);
  check.resolve({ ...inspection, text: 'private source body', sections: inspection.sections.map((section, index) => ({ ...section, text: `Extracted passage ${index + 1}` })) }); await pending;
  h.click('Continue to plan');
  assert.match(h.content(), /Generating a draft sends the selected section text to the configured AI provider\./);
  assert.match(h.content(), /5 activities per type and section, 12 per section, 48 per draft, and 24 distinct illustrations per draft/);
  assert.equal(h.all(node => node.type === 'input' && node.props.type === 'file').length, 0);
  h.click('5.1');
  const sourceText = () => h.all(node => node.type === 'textarea')[0];
  assert.equal(sourceText().props.value, 'Extracted passage 1');
  sourceText().props.onChange({ currentTarget: { value: 'Corrected passage 1' } });
  assert.match(h.content(), /Unit 5/);
  assert.doesNotMatch(h.content(), /private source body/);
  assert.equal(h.button('5.1').props['aria-pressed'], true);
  assert.equal(h.all(node => node.type === 'table').length, 1);
  assert.equal(h.all(node => node.type === 'input' && node.props.inputMode === 'numeric').length, 5);
  for (const name of labels.slice(0, 5)) assert.equal(h.count(name).props.value, '0');
  assert.doesNotMatch(h.content(), /Look and write/);
  assert.equal(h.button('Generate draft').props.disabled, true);
  h.change(labels[0], '2');
  h.click('Save section');
  assert.match(h.content(), /2 planned/);
  h.click('5.1');
  h.change(labels[0], '4');
  sourceText().props.onChange({ currentTarget: { value: 'Discard this text' } });
  h.click('Cancel');
  assert.equal(h.count(labels[0]).props.value, '2');
  h.click('5.1');
  assert.equal(sourceText().props.value, 'Corrected passage 1');
  h.click('5.2');
  assert.equal(sourceText().props.value, 'Extracted passage 2');
  assert.equal(h.button('5.1').props['aria-pressed'], false);
  assert.equal(h.button('5.2').props['aria-pressed'], true);
  assert.equal(h.count(labels[0]).props.value, '0');
  assert.match(h.content(), /Section total: 0/);
  h.change(labels[0], '3');
  h.click('Save section');
  assert.match(h.content(), /Activities planned: 5/);
  h.click('5.1');
  assert.equal(sourceText().props.value, 'Corrected passage 1');
  assert.equal(h.count(labels[0]).props.value, '2');
  h.click('Save section');
  h.click('Back to source');
  assert.equal(h.all(node => node.type === 'textarea').length, 0);
  h.click('Continue to plan');
  h.click('5.1');
  assert.equal(sourceText().props.value, 'Corrected passage 1');
  assert.equal(h.count(labels[0]).props.value, '2');
  h.click('Save section');
  assert.deepEqual(calls, [['inspect', file]]);
  const trigger = h.button('Generate draft');
  const generating = trigger.props.onClick(); await trigger.props.onClick();
  assert.deepEqual(calls, [['inspect', file], ['generate', file, [
    { sectionId: '5.1', counts: { 'match-pictures-words': 2 }, sourceText: 'Corrected passage 1' },
    { sectionId: '5.2', counts: { 'match-pictures-words': 3 } },
  ], { difficulty: 'medium', englishLevel: 'B1' }]]);
  assert.match(h.content(), /Generating draft…/);
  assert.equal(h.count(labels[0]).props.disabled, true);
  assert.equal(h.all(node => node.type === 'button' && text(node) === 'Publish module').length, 0);
  generation.resolve(draft); await generating;
  assert.match(h.content(), /Generated Unit 5/);
  assert.match(h.content(), /Generated vacation practice/);
  assert.match(h.content(), /Generated activities: 0/);
  assert.match(h.content(), /Not visible to students until you publish\./);
});

test('generation and publication failures stay recoverable, and only explicit Publish sends the real draft ID', async t => {
  const publication = defer(), calls = [];
  let failGeneration = true, failPublication = true;
  const h = harness(t, {
    inspect: async () => inspection,
    generate: async () => { if (failGeneration) throw new Error('private provider detail'); return draft; },
    publish: id => { calls.push(id); if (failPublication) return Promise.reject(new Error('private server detail')); return publication.promise; },
  });
  await h.choose(docx('unit.docx'));
  h.click('Continue to plan');
  h.change(labels[1], '1');
  h.click('Save section');
  await h.click('Generate draft');
  assert.equal(text(h.all(node => node.props.role === 'alert')[0]), 'Could not generate a draft. Check your plan and try again.');
  assert.equal(h.count(labels[1]).props.value, '1');
  h.click('Save section');
  assert.doesNotMatch(h.content(), /private provider detail|Publish module/);
  failGeneration = false; await h.click('Generate draft');
  assert.deepEqual(calls, []);
  await h.click('Publish module');
  assert.equal(text(h.all(node => node.props.role === 'alert')[0]), 'Could not confirm publication. Try again.');
  assert.match(h.content(), /Generated Unit 5/);
  assert.doesNotMatch(h.content(), /private server detail/);
  failPublication = false;
  const trigger = h.button('Publish module');
  const publishing = trigger.props.onClick(); await trigger.props.onClick();
  assert.deepEqual(calls, ['module-42', 'module-42']);
  assert.match(h.content(), /Publishing module…/);
  publication.resolve(); await publishing;
  assert.match(h.content(), /Module published and available to students\./);
  assert.doesNotMatch(h.content(), /Not visible to students until you publish\.|Publish module/);
});

test('replacement ignores stale inspection and generation locks navigation until the draft resolves', async t => {
  const first = defer(), second = defer(), third = defer(), generation = defer();
  const inspections = [first, second, third];
  const h = harness(t, { inspect: () => inspections.shift().promise, generate: () => generation.promise });
  const older = h.choose(docx('old.docx'));
  const replacement = h.choose(docx('replacement.docx'));
  first.resolve({ title: 'Stale unit', sections: [{ id: '1', title: 'Stale section' }] }); await older;
  assert.match(h.content(), /Inspecting DOCX…/);
  assert.doesNotMatch(h.content(), /Stale unit|Stale section/);
  second.resolve(inspection); await replacement;
  h.click('Continue to plan');
  h.change(labels[3], '1');
  h.click('Save section');
  const generating = h.click('Generate draft');
  assert.equal(h.button('Back to source').props.disabled, true);
  assert.equal(h.all(node => node.type === 'input' && node.props.type === 'file').length, 0);
  generation.resolve(draft); await generating;
  assert.match(h.content(), /Generated Unit 5/);
  h.click('1Source');
  h.click('Remove source');
  assert.doesNotMatch(h.content(), /Generated Unit 5|Publish module|Close friends/);
  assert.equal(h.button('Continue to plan').props.disabled, true);
  const broken = h.choose(docx('broken.docx'));
  third.reject(new Error('private source body')); await broken;
  assert.equal(text(h.all(node => node.props.role === 'alert')[0]), 'Could not inspect the DOCX. Choose a readable .docx file and try again.');
  assert.doesNotMatch(h.content(), /private source body/);
});

test('a generation mismatch keeps the plan and gives actionable feedback without exposing raw provider errors', async t => {
  const h = harness(t, {
    inspect: async () => inspection,
    generate: async () => { throw Object.assign(new Error('private source body'), { status: 502 }); },
  });
  await h.choose(docx('unit.docx'));
  h.click('Continue to plan');
  h.change(labels[0], '2');
  h.click('Save section');
  await h.click('Generate draft');
  assert.match(h.content(), /The generated activities did not match your plan. No draft was saved./);
  assert.doesNotMatch(h.content(), /private source body|Publish module/);
  assert.equal(h.count(labels[0]).props.value, '2');
});

test('draft review edits a single activity and protects unsaved changes before switching or publishing', async t => {
  const activities = [
    { id: 'first', type: 'match-pictures-words', prompt: 'Name the place.', answers: ['Park'] },
    { id: 'second', type: 'match-pictures-words', prompt: 'Name the animal.', answers: ['Dog'] },
  ];
  const h = harness(t, { inspect: async () => inspection, generate: async () => ({
    ...draft, sections: [{ ...draft.sections[0], counts: { 'match-pictures-words': 2 }, activities }],
  }) });
  await h.choose(docx('unit.docx'));
  h.click('Continue to plan');
  h.change(labels[0], '2');
  h.click('Save section');
  await h.click('Generate draft');
  const editors = () => h.all(node => typeof node.props.onDirtyChange === 'function');
  assert.deepEqual(editors().map(node => node.props.activity.id), ['first']);
  const beforeCleanNotification = h.changed();
  editors()[0].props.onDirtyChange(false);
  editors()[0].props.onDirtyChange(false);
  assert.equal(h.changed(), beforeCleanNotification);
  editors()[0].props.onDirtyChange(true);
  assert.equal(h.button('2. Match pictures and words').props.disabled, true);
  assert.equal(h.button('Publish module').props.disabled, true);
  h.click('Back to plan');
  assert.match(h.content(), /Save or discard your activity changes/);
  assert.deepEqual(editors().map(node => node.props.activity.id), ['first']);
  editors()[0].props.onDirtyChange(false);
  h.click('2. Match pictures and words');
  assert.deepEqual(editors().map(node => node.props.activity.id), ['second']);
  h.click('Back to plan');
  assert.equal(h.count(labels[0]).props.value, '2');
  h.click('Return to draft');
  assert.deepEqual(editors().map(node => node.props.activity.id), ['second']);
});

test('adding from DOCX retains the private draft ID, plan and settings without publishing', async t => {
  const calls = [];
  const h = harness(t, {
    inspect: async () => inspection,
    listModules: async () => [{ id: 'published-1', title: 'Unit 1', state: 'published' }, { id: 'draft-b', title: 'Unit 2', state: 'draft' }],
    createRevision: async id => { calls.push(['revision', id]); return draft; },
    appendActivities: async (...args) => { calls.push(['append', ...args]); return draft; },
    publish: async id => { calls.push(['publish', id]); },
  });
  await h.click('Load modules');
  await h.click('Edit published');
  h.click('Add from DOCX');
  await h.choose(docx('additional.docx'));
  h.click('Remove source');
  h.click('Cancel and return to draft');
  assert.ok(h.button('Add from DOCX'));
  h.click('Add from DOCX');
  assert.equal(h.button('Open draft').props.disabled, true);
  await h.choose(docx('additional-again.docx'));
  h.click('Continue to plan');
  h.click('5.2');
  h.change(labels[0], '2');
  await h.click('Add activities to draft');
  assert.deepEqual(calls[0], ['revision', 'published-1']);
  assert.equal(calls[1][0], 'append');
  assert.equal(calls[1][1], 'module-42');
  assert.equal(calls[1][2].name, 'additional-again.docx');
  assert.deepEqual(calls[1][3], [{ sectionId: '5.2', counts: { 'match-pictures-words': 2 } }]);
  assert.deepEqual(calls[1][4], { difficulty: 'medium', englishLevel: 'B1' });
  assert.deepEqual(calls.filter(call => call[0] === 'publish'), []);
});

test('objective-only generation submits the corrected section text with zero classic activity counts', async t => {
  const calls = [];
  const h = harness(t, {
    inspect: async () => ({ ...inspection, sections: [{ ...inspection.sections[0], objective: { mode: 'writing', text: 'Write about the trip.' } }] }),
    generate: async (...args) => { calls.push(args); return draft; },
  });
  await h.choose(docx('objectives.docx'));
  h.click('Continue to plan');
  h.click('5.1');
  h.all(node => node.type === 'textarea')[0].props.onChange({ currentTarget: { value: 'The reviewed trip passage.' } });
  const objectiveSwitch = () => h.all(node => node.props?.role === 'switch' && node.props?.['aria-label'] === 'Writing')[0];
  assert.equal(objectiveSwitch().props['aria-checked'], false);
  objectiveSwitch().props.onClick();
  h.click('Cancel');
  h.click('5.1');
  assert.equal(objectiveSwitch().props['aria-checked'], false);
  h.all(node => node.type === 'textarea')[0].props.onChange({ currentTarget: { value: 'The reviewed trip passage.' } });
  objectiveSwitch().props.onClick();
  h.click('Save section');
  await h.click('Generate draft');
  assert.deepEqual(calls[0][1], [{ sectionId: '5.1', counts: {}, objectiveEnabled: true, sourceText: 'The reviewed trip passage.' }]);
});
