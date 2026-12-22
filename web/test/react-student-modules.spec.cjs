const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

require.extensions['.tsx'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  fileName: file,
}).outputText, file);
require.extensions['.css'] = () => {};
const { StudentModulesView } = require('../src/features/modules/StudentModulesView.tsx');
const { ModuleActivityView } = require('../src/features/modules/ModuleActivityView.tsx');

// Exercise rendered controls without a server, browser dependency, speech device, or provider.
function harness(Component, props) {
  const original = Object.fromEntries(['useState', 'useRef', 'useEffect', 'useId'].map(key => [key, React[key]]));
  const slots = [];
  const pending = [];
  let cursor = 0;
  React.useState = initial => {
    const i = cursor++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
  };
  React.useRef = value => React.useState({ current: value })[0];
  React.useId = () => `test-${cursor++}`;
  React.useEffect = (fn, deps) => {
    const i = cursor++;
    const prev = slots[i];
    if (!prev || !deps || deps.some((dep, j) => !Object.is(prev.deps[j], dep))) {
      slots[i] = { deps, cleanup: prev?.cleanup };
      pending.push(() => { prev?.cleanup?.(); slots[i].cleanup = fn(); });
    }
  };
  return {
    render() { cursor = 0; return Component(props); },
    async flush() { pending.splice(0).forEach(fn => fn()); await new Promise(setImmediate); },
    html(tree) {
      const mocked = Object.fromEntries(Object.keys(original).map(key => [key, React[key]]));
      Object.assign(React, original);
      try { return markup(tree); }
      finally { Object.assign(React, mocked); }
    },
    close() { slots.forEach(slot => slot?.cleanup?.()); Object.assign(React, original); },
  };
}

function nodes(tree) {
  return !React.isValidElement(tree) || tree.props.hidden ? [] : [tree, ...React.Children.toArray(tree.props.children).flatMap(nodes)];
}
function copy(tree) {
  return React.Children.toArray(tree?.props?.children).map(child => React.isValidElement(child) ? copy(child) : child).join('');
}
function find(tree, match, description) {
  const node = nodes(tree).find(match);
  assert.ok(node, description ?? 'expected an element');
  return node;
}
const button = (tree, name) => find(tree, el => el.type === 'button' && (el.props['aria-label'] ?? copy(el)) === name, name);
const click = (tree, name) => button(tree, name).props.onClick();
const formSubmit = tree => find(tree, el => el.type === 'form').props.onSubmit({ preventDefault() {} });
const markup = element => renderToStaticMarkup(element);
const visual = { url: '/media/scene.png', alt: 'A street with a market' };
const write = { id: 'a', type: 'look-write', prompt: 'Describe the market.', visual };
const reveal = { id: 'b', type: 'reveal-card', prompt: 'What phrase fits?' };
const read = { id: 'c', type: 'read-choose', prompt: 'Select the time.', passage: 'It closes at five.', options: ['Five', 'Six'] };

function drag(source, target) {
  const data = new Map();
  const dataTransfer = { setData: (key, value) => data.set(key, value), getData: key => data.get(key) ?? '' };
  source.props.onDragStart({ dataTransfer });
  target.props.onDrop({ dataTransfer, preventDefault() {}, stopPropagation() {} });
}

test('catalogue, unit completion and section-only progress use the injected records', async () => {
  const calls = [];
  const item = { id: 'unit-5', title: 'Unit 5: Getting around', completion: { completed: 2, total: 3, sections: [
    { id: '5.1', title: '5.1 Market', completed: 1, total: 2 },
    { id: '5.2', title: '5.2 Hours', completed: 1, total: 1 },
  ] } };
  const detail = { ...item, sections: [
    { id: '5.1', title: '5.1 Market', activities: [write, { ...reveal, progress: { attempts: 1, firstScore: null, bestScore: null, completed: true } }] },
    { id: '5.2', title: '5.2 Hours', activities: [{ ...read, progress: { attempts: 2, firstScore: 0, bestScore: 100, completed: true } }] },
  ] };
  const h = harness(StudentModulesView, {
    listModules: async () => { calls.push('list'); return [item]; },
    loadModule: async id => { calls.push(id); return detail; },
    submitAttempt: async () => assert.fail('viewing progress must not record an attempt'),
  });
  try {
    assert.match(copy(h.render()), /Loading modules…/);
    await h.flush();
    const catalogue = h.render();
    assert.match(copy(catalogue), /Modules/);
    assert.match(copy(catalogue), /2 of 3 activities finished/);
    assert.match(h.html(catalogue), /sm-card-progress[\s\S]*sm-progress-fill/);
    assert.match(h.html(catalogue), /sm-progress-segments[\s\S]*5\.1 Market: 1 of 2 finished[\s\S]*width:50%[\s\S]*5\.2 Hours: 1 of 1 finished[\s\S]*width:100%/);
    click(catalogue, 'Unit 5: Getting around');
    assert.match(copy(h.render()), /Loading unit…/);
    await h.flush();
    const overview = h.render();
    assert.match(h.html(overview), /sm-root sm-wide[\s\S]*sm-unit-sections/);
    assert.match(h.html(overview), /Unit completion.*2 of 3 activities finished/);
    assert.doesNotMatch(copy(overview), /First score|Describe the market|Select the time/);
    click(overview, '5.1 Market');
    let section = h.render();
    assert.match(h.html(section), /Section completion.*1 of 2 activities finished/);
    const exercise = find(section, el => el.type === ModuleActivityView);
    assert.equal(exercise.props.activity.id, write.id);
    assert.doesNotMatch(copy(section), /5\.2 Hours|Select the time/);
    click(section, 'My progress');
    section = h.render();
    assert.match(h.html(section), />Not started<.*>No attempts yet</);
    assert.match(h.html(section), />Viewed<.*>Not graded</);
    assert.doesNotMatch(h.html(section), /First score|5\.2 Hours|>100</);
    click(section, 'Back to unit');
    click(h.render(), '5.2 Hours');
    click(h.render(), 'My progress');
    const scored = h.html(h.render());
    assert.match(scored, /First score<\/dt><dd>0</);
    assert.match(scored, /Best score<\/dt><dd>100</);
    assert.doesNotMatch(scored, /Describe the market/);
    click(h.render(), 'Back to unit');
    click(h.render(), 'Back to modules');
    assert.match(copy(h.render()), /Unit 5: Getting around/);
    assert.deepEqual(calls, ['list', 'unit-5']);
  } finally { h.close(); }
});

test('embedded modules open the selected unit directly', async () => {
  const opened = [];
  const h = harness(StudentModulesView, {
    embedded: true,
    listModules: async () => [{ id: 'unit-5', title: 'Unit 5' }],
    onOpenUnit: id => opened.push(id),
    loadModule: async () => assert.fail('the inline list should navigate instead of opening an in-place overview'),
  });
  try {
    await h.flush();
    h.render();
    await h.flush();
    const view = h.render();
    assert.match(h.html(view), /<h3[^>]*>Modules<\/h3>/);
    click(view, 'Unit 5');
    assert.deepEqual(opened, ['unit-5']);
    assert.doesNotMatch(copy(h.render()), /Loading unit/);
  } finally { h.close(); }
});

test('a preselected module opens without fetching the catalogue and returns to the main page', async () => {
  const calls = [];
  const h = harness(StudentModulesView, {
    initialUnitId: 'unit-5',
    onBackToModules: () => calls.push('main'),
    listModules: async () => assert.fail('direct navigation should not fetch the catalogue'),
    loadModule: async id => { calls.push(id); return { id, title: 'Unit 5', sections: [] }; },
  });
  try {
    h.render();
    await h.flush();
    assert.match(copy(h.render()), /Unit 5/);
    click(h.render(), 'Back to modules');
    assert.deepEqual(calls, ['unit-5', 'main']);
  } finally { h.close(); }
});

test('only saved attempts refresh unit and section progress from the server', async () => {
  const item = { id: 'unit-5', title: 'Unit 5' };
  const answer = { text: 'A busy market' };
  const calls = [];
  let loadCount = 0;
  let progress;
  const h = harness(StudentModulesView, {
    listModules: async () => [item],
    loadModule: async () => {
      loadCount++;
      return { ...item, sections: [{ id: '5.1', title: '5.1 Market', activities: [{ ...write, progress }] }] };
    },
    submitAttempt: async (...args) => {
      calls.push(args);
      if (calls.length === 1) throw new Error('Rejected');
      progress = { attempts: 1, firstScore: 0, bestScore: 0, completed: true };
      return { score: 0, feedback: 'Try again.' };
    },
  });
  const attempt = () => find(h.render(), el => el.type === ModuleActivityView).props.onAttempt(answer);
  try {
    h.render(); await h.flush();
    click(h.render(), 'Unit 5');
    h.render(); await h.flush();
    click(h.render(), '5.1 Market');
    await assert.rejects(attempt(), { message: 'Rejected' });
    h.render(); await h.flush();
    assert.equal(loadCount, 1);
    click(h.render(), 'My progress');
    assert.match(h.html(h.render()), />Not started<.*>No attempts yet</);
    click(h.render(), 'Practice');
    assert.deepEqual(await attempt(), { score: 0, feedback: 'Try again.' });
    h.render(); await h.flush();
    assert.equal(loadCount, 2);
    click(h.render(), 'My progress');
    const section = h.html(h.render());
    assert.match(section, /Section completion.*1 of 1 activities finished/);
    assert.match(section, />Completed<.*>1 attempt<.*First score<\/dt><dd>0/);
    click(h.render(), 'Back to unit');
    assert.match(h.html(h.render()), /Unit completion.*1 of 1 activities finished/);
    assert.deepEqual(calls, [[item.id, write.id, answer], [item.id, write.id, answer]]);
  } finally { h.close(); }
});

test('image is prominent before controls, unavailable images are explicit, and reveal is server-only', async () => {
  const html = markup(React.createElement(ModuleActivityView, { activity: write, onAttempt: async () => assert.fail() }));
  assert.match(html, /<img[^>]*src="\/media\/scene\.png"[^>]*alt="A street with a market"/);
  assert.ok(html.indexOf('<img') < html.indexOf('<textarea'));
  const calls = [];
  const h = harness(ModuleActivityView, {
    activity: reveal,
    onAttempt: async answer => { calls.push(answer); return { score: null, feedback: 'Card viewed.', revealedAnswer: 'Catch the bus' }; },
  });
  try {
    const initial = h.render();
    assert.match(h.html(initial), /No image available/);
    assert.doesNotMatch(copy(initial), /Catch the bus|Card viewed/);
    await formSubmit(initial);
    assert.deepEqual(calls, [{ reveal: true }]);
    assert.match(copy(h.render()), /Card viewed\..*Not graded.*Catch the bus/);
  } finally { h.close(); }
});

test('match and build preserve exact picture and duplicate-token IDs across native drag and keyboard/tap', async () => {
  const match = { id: 'm', type: 'match-pictures-words', prompt: 'Match the pictures.', pictures: [
    { id: 'p-a', visual: { ...visual, alt: 'First picture' } }, { id: 'p-b', visual: { ...visual, alt: 'Second picture' } },
  ], words: ['market', 'street'] };
  const build = { id: 's', type: 'build-sentence', prompt: 'Build the sentence.', tokens: [
    { id: 'x', text: 'go' }, { id: 'y', text: 'we' }, { id: 'z', text: 'go' },
  ] };
  const answers = [];
  const onAttempt = async answer => { answers.push(answer); return { score: 100, feedback: 'Saved.' }; };
  const m = harness(ModuleActivityView, { activity: match, onAttempt });
  try {
    assert.equal(button(m.render(), 'Check answer').props.disabled, true);
    await formSubmit(m.render());
    click(m.render(), 'Choose market');
    click(m.render(), 'Picture 1: First picture. No word placed');
    drag(button(m.render(), 'Choose street'), button(m.render(), 'Picture 2: Second picture. No word placed'));
    assert.equal(button(m.render(), 'Check answer').props.disabled, false);
    await formSubmit(m.render());
  } finally { m.close(); }
  const s = harness(ModuleActivityView, { activity: build, onAttempt });
  try {
    assert.equal(button(s.render(), 'Check answer').props.disabled, false);
    assert.doesNotMatch(copy(s.render()), /Place words here/);
    button(s.render(), 'Select we (position 2)').props.onKeyDown({ altKey: true, key: 'ArrowLeft', preventDefault() {} });
    drag(button(s.render(), 'Select go (position 3)'), button(s.render(), 'Select go (position 2)'));
    assert.equal(button(s.render(), 'Select go (position 2)').props['aria-pressed'], true);
    await formSubmit(s.render());
    assert.deepEqual(answers, [{ matches: { 'p-a': 'market', 'p-b': 'street' } }, { order: ['y', 'z', 'x'] }]);
  } finally { s.close(); }
});

test('sentence hint reorders the same row and requires reset even after hiding it', async () => {
  const h = harness(ModuleActivityView, {
    activity: { id: 's', type: 'build-sentence', prompt: 'Reorder the words.', tokens: [
      { id: 'word-1', text: 'today.' }, { id: 'word-3', text: 'we' }, { id: 'word-2', text: 'walk' },
    ] },
    onHint: async () => ({ answer: 'we walk today.', orderedTokenIds: ['word-3', 'word-2', 'word-1'] }),
    onAttempt: async () => assert.fail('reviewing a solution must not submit an attempt'),
  });
  const row = () => copy(find(h.render(), node => node.props['aria-label'] === 'Your sentence'));
  try {
    assert.equal(row(), 'today.wewalk');
    assert.equal(nodes(h.render()).some(node => node.props['aria-label'] === 'Available words'), false);
    button(h.render(), 'Select today. (position 1)').props.onKeyDown({ altKey: true, key: 'ArrowRight', preventDefault() {} });
    assert.equal(row(), 'wetoday.walk');
    click(h.render(), 'Show correct answer');
    await new Promise(setImmediate);
    assert.equal(row(), 'wewalktoday.');
    assert.doesNotMatch(copy(h.render()), /Correct order shown\. Reset your answer to try again\./);
    assert.equal(find(h.render(), node => node.type === 'fieldset').props.disabled, true);
    click(h.render(), 'Hide correct answer');
    assert.equal(row(), 'wetoday.walk');
    assert.equal(button(h.render(), 'Check answer').props.disabled, true);
    await formSubmit(h.render());
    click(h.render(), 'Reset answer');
    assert.equal(row(), 'today.wewalk');
    assert.equal(find(h.render(), node => node.type === 'fieldset').props.disabled, false);
  } finally { h.close(); }
});
test('match keeps placed words on their pictures, moves them, marks each pair, and fetches hints only on demand', async () => {
  const activity = { id: 'm', type: 'match-pictures-words', prompt: 'Match.', pictures: [
    { id: 'p1', visual: { ...visual, alt: 'One' } }, { id: 'p2', visual: { ...visual, alt: 'Two' } },
  ], words: ['market', 'street'] };
  const attempts = [];
  const hints = [];
  const h = harness(ModuleActivityView, {
    activity,
    onAttempt: async answer => { attempts.push(answer); return { score: 50, feedback: 'Review the red pair.', matchResults: { p1: true, p2: false } }; },
    onHint: async () => { hints.push('hint'); return { answer: 'market; garden', matchingWords: { p1: 'market', p2: 'garden' } }; }, onListen: async () => [new Blob()],
  });
  try {
    assert.deepEqual(hints, []);
    const hintButton = find(h.render(), node => node.type === 'button' && node.props['aria-label'] === 'Show correct answer');
    assert.match(h.html(hintButton), /class="sm-hint-toggle"[^>]*><svg[^>]*aria-hidden="true"[\s\S]*<\/svg>Show hint<\/button>/);
    click(h.render(), 'Choose market');
    click(h.render(), 'Picture 1: One. No word placed');
    assert.equal(nodes(find(h.render(), node => node.type === 'div' && node.props['aria-label'] === 'Word bank'))
      .filter(node => node.type === 'button' && node.props['aria-label']?.startsWith('Choose ')).length, 1);
    click(h.render(), 'Choose street');
    click(h.render(), 'Picture 2: Two. No word placed');
    await formSubmit(h.render());
    assert.equal(button(h.render(), 'Picture 1: One. market. Correct match').props.className.includes('sm-match-correct'), true);
    assert.equal(button(h.render(), 'Picture 2: Two. street. Incorrect match').props.className.includes('sm-match-incorrect'), true);
    click(h.render(), 'Show correct answer');
    await new Promise(setImmediate);
    assert.deepEqual(hints, ['hint']);
    assert.match(copy(button(h.render(), 'Picture 1: One. market. Correct match. Correct word: market')), /Correct word: market/);
    assert.match(copy(button(h.render(), 'Picture 2: Two. street. Incorrect match. Correct word: garden')), /Correct word: garden/);
    assert.equal(find(h.render(), node => node.type === 'fieldset').props.disabled, true);
    click(h.render(), 'Hide correct answer');
    assert.doesNotMatch(copy(h.render()), /Correct word:/);
    assert.equal(find(h.render(), node => node.type === 'fieldset').props.disabled, true);
    click(h.render(), 'Show correct answer');
    assert.deepEqual(hints, ['hint']);
    assert.match(copy(h.render()), /Correct word: garden/);
    click(h.render(), 'Reset answer');
    assert.equal(find(h.render(), node => node.type === 'fieldset').props.disabled, false);
    assert.equal(button(h.render(), 'Check answer').props.disabled, true);
    assert.doesNotMatch(copy(h.render()), /Correct word:/);
    assert.deepEqual(attempts, [{ matches: { p1: 'market', p2: 'street' } }]);
  } finally { h.close(); }
});

test('reset invalidates a pending matching hint without locking the new attempt', async () => {
  let resolveHint;
  const h = harness(ModuleActivityView, {
    activity: { id: 'm', type: 'match-pictures-words', prompt: 'Match the picture.', pictures: [{ id: 'picture-1' }], words: ['park'] },
    onAttempt: async () => assert.fail('hint is not an attempt'),
    onHint: () => new Promise(resolve => { resolveHint = resolve; }),
  });
  try {
    click(h.render(), 'Show correct answer');
    click(h.render(), 'Reset answer');
    resolveHint({ answer: 'picture-1: park', matchingWords: { 'picture-1': 'park' } });
    await new Promise(setImmediate);
    assert.doesNotMatch(copy(h.render()), /Correct word: park/);
    assert.equal(find(h.render(), node => node.type === 'fieldset').props.disabled, false);
    click(h.render(), 'Choose park');
    click(h.render(), 'Picture 1: Image unavailable. No word placed');
    assert.equal(button(h.render(), 'Check answer').props.disabled, false);
  } finally { h.close(); }
});

test('a text hint can be hidden and shown again without another request', async () => {
  let requests = 0;
  const h = harness(ModuleActivityView, {
    activity: { id: 'text', type: 'fill-blank', prompt: 'Fill the blank.', sentence: 'Walk to the ___.' },
    onAttempt: async () => assert.fail('hint is not an attempt'),
    onHint: async () => { requests++; return { answer: 'park' }; },
  });
  try {
    click(h.render(), 'Show correct answer');
    await new Promise(setImmediate);
    assert.match(copy(h.render()), /Correct answer: park/);
    click(h.render(), 'Hide correct answer');
    assert.doesNotMatch(copy(h.render()), /Correct answer: park/);
    click(h.render(), 'Show correct answer');
    assert.match(copy(h.render()), /Correct answer: park/);
    assert.equal(requests, 1);
  } finally { h.close(); }
});

test('stopping pending Piper synthesis prevents late playback without another request', async () => {
  let resolveAudio;
  const originalAudio = global.Audio;
  let requests = 0;
  global.Audio = function Audio() { assert.fail('cancelled audio must not start'); };
  const h = harness(ModuleActivityView, {
    activity: { id: 'l', type: 'listen-decide', prompt: 'Listen.', readAloud: 'A sentence.', statement: 'True?' },
    onAttempt: async () => ({ score: 1, feedback: 'Saved.' }), onHint: async () => 'true',
    onListen: () => { requests += 1; return new Promise(resolve => { resolveAudio = resolve; }); },
  });
  try {
    click(h.render(), 'Play audio');
    click(h.render(), 'Stop audio');
    resolveAudio([new Blob(['wav'])]);
    await new Promise(setImmediate);
    assert.equal(requests, 1);
    assert.match(copy(h.render()), /Audio stopped\./);
  } finally { h.close(); global.Audio = originalAudio; }
});

test('text, read and listen send only answers; rejected attempts do not show a score or count and can be retried', async () => {
  const fixtures = [
    [{ id: 'f', type: 'fill-blank', prompt: 'Fill the blank.', sentence: 'I ___ home.' }, { text: 'go' }],
    [write, { text: 'A market' }], [read, { selected: 0 }],
    [{ id: 'l', type: 'listen-decide', prompt: 'Listen.', readAloud: 'The bus is late.', statement: 'The bus is early.' }, { value: false }],
  ];
  for (const [activity, answer] of fixtures) {
    const calls = [];
    const h = harness(ModuleActivityView, { activity, onAttempt: async input => {
      calls.push(input);
      if (calls.length === 1) throw new Error('transport details');
      return { score: 0, feedback: 'Try again.' };
    } });
    try {
      let tree = h.render();
      assert.equal(button(tree, 'Check answer').props.disabled, true);
      if ('text' in answer) {
        if (activity.type === 'fill-blank') assert.match(copy(tree), /I ___ home\./);
        find(tree, node => node.type === 'input' || node.type === 'textarea').props.onChange({ target: { value: answer.text } });
      } else if ('selected' in answer) {
        assert.match(copy(tree), /It closes at five\./);
        click(tree, 'Five');
      } else {
        assert.match(copy(tree), /The bus is early\./);
        assert.match(copy(tree), /Transcript.*The bus is late\./);
        click(tree, 'False');
      }
      await formSubmit(h.render());
      tree = h.render();
      assert.equal(copy(find(tree, node => node.props.role === 'alert')), 'Could not save the attempt. Try again.');
      assert.doesNotMatch(copy(tree), /transport details|Score:|Try again\.(?:Score|Not graded)/);
      assert.equal(button(tree, 'Check answer').props.disabled, false);
      await formSubmit(tree);
      assert.match(copy(h.render()), /Try again\.Score: 0/);
      assert.deepEqual(calls, [answer, answer]);
    } finally { h.close(); }
  }
});

test('student motion is bounded to meaningful controls and preserves accessible progress', () => {
  const css = fs.readFileSync(require.resolve('../src/features/modules/student-modules.css'), 'utf8');
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /\.sm-progress-fill[^}]*transition:\s*width/);
  assert.match(css, /\.sm-arrival[^}]*animation:/);
  assert.match(css, /\.sm-feedback/);
  assert.match(css, /\.sm-next/);
  assert.match(markup(React.createElement('progress', { 'aria-label': 'Section completion', value: 1, max: 2 })), /aria-label="Section completion"[^>]*value="1"[^>]*max="2"/);
});
