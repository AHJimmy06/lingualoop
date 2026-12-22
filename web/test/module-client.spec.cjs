const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  }).outputText, filename);
};
const { createModuleClient } = require('../src/features/modules/module-client.ts');

test('long English listening scripts are sent to Piper without splitting words', async () => {
  const calls = [];
  const wav = new Blob(['wave'], { type: 'audio/wav' });
  const client = createModuleClient({
    synthesize: async (language, text) => {
      calls.push({ language, text });
      return { ok: true, wav };
    },
  });
  const text = 'To be continued. '.repeat(29) + 'You will understand the pronunciation.';
  assert.deepEqual(await client.synthesize(text), [wav, wav]);
  assert.equal(calls.map(call => call.text).join(' '), text);
  assert.ok(calls.every(call => call.language === 'en' && call.text.length <= 500
    && Buffer.byteLength(call.text) <= 2000));
});

test('writing feedback is posted to the selected module section with only learner text', async () => {
  const calls = [];
  const feedback = { syntax: 'Clear sentences.', coherence: 'Ideas connect.', nextStep: 'Add an example.' };
  const client = createModuleClient({
    postLanguagePractice: async (url, body) => { calls.push([url, body]); return Response.json(feedback); },
  });
  assert.deepEqual(await client.writingFeedback('module/1', 'section 2', 'My response.'), feedback);
  assert.deepEqual(calls, [[
    '/api/language-practice/modules/module%2F1/sections/section%202/writing-feedback', { text: 'My response.' },
  ]]);
});

test('teacher generation submits confirmed level settings separately without changing the plan', async () => {
  const client = createModuleClient({
    postLanguagePractice: async (url, form) => {
      assert.equal(url, '/api/language-practice/modules/drafts');
      assert.deepEqual(JSON.parse(form.get('plan')), [{ sectionId: '5.1', counts: { 'look-write': 1 } }]);
      assert.deepEqual(JSON.parse(form.get('settings')), { difficulty: 'hard', englishLevel: 'B2' });
      return Response.json({ id: 'draft' });
    },
  });
  const docx = new File(['fixture'], 'lesson.docx');
  assert.deepEqual(await client.teacher.generate(docx, [{ sectionId: '5.1', counts: { 'look-write': 1 } }],
    { difficulty: 'hard', englishLevel: 'B2' }), { id: 'draft' });
});

test('teacher revision operations use the private revision endpoints and return refreshed drafts', async () => {
  const calls = [];
  const updated = { id: 'module-1', title: 'Unit 1', sections: [] };
  const client = createModuleClient({
    getWithRefresh: async url => { calls.push(['get', url]); return Response.json({ modules: [{ id: 'module-1', title: 'Unit 1', state: 'published' }] }); },
    postLanguagePractice: async (url, body) => { calls.push(['post', url, body]); return Response.json(updated); },
  });
  assert.deepEqual(await client.teacher.listModules(), [{ id: 'module-1', title: 'Unit 1', state: 'published' }]);
  assert.deepEqual(await client.teacher.createRevision('module/1'), updated);
  assert.deepEqual(await client.teacher.removeActivity('module/1', 'activity/1'), updated);
  assert.deepEqual(calls.map(call => call.slice(0, 2)), [
    ['get', '/api/language-practice/modules'],
    ['post', '/api/language-practice/modules/module%2F1/revisions'],
    ['post', '/api/language-practice/modules/drafts/module%2F1/activities/activity%2F1/remove'],
  ]);
});

test('appending DOCX activities targets the existing draft with its plan and settings', async () => {
  const calls = [];
  const updated = { id: 'existing-draft', title: 'Unit 1', sections: [] };
  const client = createModuleClient({
    postLanguagePractice: async (url, body) => { calls.push([url, body]); return Response.json(updated); },
  });
  const file = new File(['source'], 'lesson.docx');
  const plan = [{ sectionId: '1.1', counts: { 'match-pictures-words': 2 }, sourceText: 'Passage' }];
  const settings = { difficulty: 'medium', englishLevel: 'A2' };
  assert.deepEqual(await client.teacher.appendActivities('existing-draft', file, plan, settings), updated);
  assert.equal(calls[0][0], '/api/language-practice/modules/drafts/existing-draft/append');
  assert.equal(calls[0][1].get('docx').name, 'module.docx');
  assert.deepEqual(JSON.parse(calls[0][1].get('plan')), plan);
  assert.deepEqual(JSON.parse(calls[0][1].get('settings')), settings);
});
