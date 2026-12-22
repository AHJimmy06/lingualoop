const assert = require('node:assert/strict');
const test = require('node:test');
const { parseModuleDocx } = require('../../dist/modules/module-docx');
const { zip, docx, word, paragraph: p } = require('./fixtures/module-docx.cjs');

const invalid = 'The file is not a valid supported DOCX document.';
const oversized = 'The DOCX exceeds the permitted size or complexity.';
const noSections = 'No numbered sections were found in the DOCX.';
const reject = (bytes, message) => assert.rejects(parseModuleDocx(bytes), { message });
const heading = p('5.1 Have you ever…?');
const basic = word(p('UNIT 5') + heading + p('Ask a partner about their experiences.'));

test('keeps overview objectives tied to their numbered sections when detailed text replaces the overview', async () => {
  const bytes = docx(word(p('UNIT 5') +
    p('5.1 Experiences') + p('Talk about unusual life experiences.') +
    p('5.2 A story') + p('Learning objective: Write a short story about a trip.') +
    p('5.1 Experiences') + p('For example, Mia has climbed a mountain.') +
    p('5.2 A story') + p('Use a beginning, middle, and ending.') +
    p('5.3 Grammar') + p('Read this explanation.') + p('Write five sentences as practice.') +
    p('5.4 Reading') + p('Objective: Identify the main idea in a short article.')));
  const parsed = await parseModuleDocx(bytes);
  assert.deepEqual(parsed.sections.map(({ id, objective }) => [id, objective]), [
    ['5.1', { mode: 'speaking', text: 'Talk about unusual life experiences.' }],
    ['5.2', { mode: 'writing', text: 'Write a short story about a trip.' }],
    ['5.3', undefined],
    ['5.4', { mode: 'general', text: 'Identify the main idea in a short article.' }],
  ]);
  assert.equal(parsed.sections[0].text, 'For example, Mia has climbed a mountain.');
});

test('uses the detailed block per ID, preserves split runs and table paragraphs, and never merges equal titles', async () => {
  const bytes = docx(word(
    p('UNIT ', '5: Experiences') + heading + p('Overview only.') +
    p('5.2 Have you ever…?') +
    p('In the second section of the unit, you will learn and practice ways to describe experiences using the present perfect tense.') +
    p('5.', '1 Have ', 'you ever…?') +
    p('Have ', 'you ever traveled?', ' Ask &amp; answer.') +
    '<w:tbl><w:tr><w:tc>' + p('Use ', 'complete sentences.') + '</w:tc><w:tc>' +
    '<w:p><w:r><w:t>Compare</w:t><w:tab/><w:t>answers</w:t><w:br/><w:t>then swap.</w:t></w:r></w:p>' +
    '</w:tc></w:tr></w:tbl>' +
    p('5.2 Have you ever…?') + p('Use the present perfect to describe past experiences.') +
    p('5.1 Have you ever…?')
  ), { extra: [{ name: 'word/_rels/document.xml.rels', data: 'Ignored, never parsed or followed.' }] });

  assert.deepEqual(await parseModuleDocx(bytes), {
    title: 'UNIT 5: Experiences',
    sections: [
      { id: '5.1', title: 'Have you ever…?', text: 'Have you ever traveled? Ask & answer.\nUse complete sentences.\nCompare answers\nthen swap.' },
      { id: '5.2', title: 'Have you ever…?', text: 'Use the present perfect to describe past experiences.' },
    ],
  });
});

test('pairs a duplicate heading with its own content and excludes other units and inline references', async () => {
  const bytes = docx(word(
    p('Unit 5') + p('4.1 Wrong unit') + p('Do not include this.') +
    p('5.1 Overview label') + p('Preview.') +
    p('5.1 Detailed label') + p('See section 5.2 for more examples.') +
    p('5.1 million people use the phrase.') +
    p('6.1 Another unit') + p('Do not include this either.') +
    p('5.2 Practice') + p('Try the questions.')
  ));

  assert.deepEqual(await parseModuleDocx(bytes), {
    title: 'Unit 5',
    sections: [
      { id: '5.1', title: 'Detailed label', text: 'See section 5.2 for more examples.\n5.1 million people use the phrase.' },
      { id: '5.2', title: 'Practice', text: 'Try the questions.' },
    ],
  });
});

test('accepts a lowercase numbered title with a Word heading style, but not a numbered exercise in prose', async () => {
  const bytes = docx(word(
    p('Unit 5') + heading + p('Talk about a trip.') +
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>' +
    '<w:r><w:t>5.2 asking for directions</w:t></w:r></w:p>' +
    p('Ask how to reach the station.') +
    '<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr>' +
    '<w:r><w:t>5.3 complete the exercise in pairs.</w:t></w:r></w:p>'
  ));

  assert.deepEqual(await parseModuleDocx(bytes), {
    title: 'Unit 5',
    sections: [
      { id: '5.1', title: 'Have you ever…?', text: 'Talk about a trip.', objective: { mode: 'speaking', text: 'Talk about a trip.' } },
      { id: '5.2', title: 'asking for directions', text: 'Ask how to reach the station.\n5.3 complete the exercise in pairs.', objective: { mode: 'speaking', text: 'Ask how to reach the station.' } },
    ],
  });
});

test('recognizes strict Word namespaces and uses a numbered unit title fallback without inventing content', async () => {
  const xml = word(heading + p('Discuss experiences.'), 'http://purl.oclc.org/ooxml/wordprocessingml/main');
  assert.deepEqual(await parseModuleDocx(docx(xml)), {
    title: 'Unit 5',
    sections: [{ id: '5.1', title: 'Have you ever…?', text: 'Discuss experiences.', objective: { mode: 'speaking', text: 'Discuss experiences.' } }],
  });
});

test('rejects prose without numbered headings and explicit units with only mismatched headings', async () => {
  await reject(docx(word(p('Unit 5') + p('In section 5.1 we discuss experiences.') + p('5.1 million is a number.'))), noSections);
  await reject(docx(word(p('Unit 5') + p('6.1 Wrong unit') + p('Some content.'))), noSections);
});

test('rejects non-DOCX packages, duplicate document parts, corruption and unsupported ZIP entries', async () => {
  await reject(Buffer.from('%PDF-1.7'), invalid);
  await reject(docx(basic).subarray(0, 90), invalid);
  await reject(zip([{ name: 'word/document.xml', data: basic }]), invalid);
  await reject(docx(basic, { manifest: '<Types/>' }), invalid);
  await reject(docx(basic, { extra: [{ name: 'word/document.xml', data: basic }] }), invalid);
  await reject(docx(basic, { document: { crc: 0 } }), invalid);
  await reject(docx(basic, { extra: [{ name: '../outside.xml' }] }), invalid);
  await reject(docx(basic, { extra: [{ name: 'unused.bin', flags: 1 }] }), invalid);
  await reject(docx(basic, { document: { method: 99 } }), invalid);
});

test('rejects malformed, non-Word, and DTD-bearing XML without exposing its content', async () => {
  await reject(docx(basic.replace('</w:body>', '')), invalid);
  await reject(docx(word(heading, 'urn:not-word')), invalid);
  await reject(docx(basic.replace('UNIT 5', '&unknown;')), invalid);
  await reject(docx(basic.replace('?><', '?><!DOCTYPE w:document SYSTEM "https://example.invalid/ignored"><')), invalid);
  await reject(docx(Buffer.concat([Buffer.from(basic.slice(0, -1)), Buffer.from([0xff])])), invalid);
});

test('accepts approximately 8.5 MB of Word XML when the extracted text is small', async () => {
  const xml = basic.replace('</w:body>', `<!--${'a'.repeat(8_500_000)}--></w:body>`);
  assert.deepEqual(await parseModuleDocx(docx(xml)), {
    title: 'UNIT 5',
    sections: [{ id: '5.1', title: 'Have you ever…?', text: 'Ask a partner about their experiences.', objective: { mode: 'speaking', text: 'Ask a partner about their experiences.' } }],
  });
});

test('enforces compressed byte, ZIP inventory, inflated XML and extracted text budgets', async () => {
  await reject(Buffer.alloc(16 * 1024 * 1024 + 1), oversized);
  await reject(docx(basic, { extra: Array.from({ length: 511 }, (_, i) => ({ name: `media/${i}` })) }), oversized);
  await reject(docx(basic, {
    extra: Array.from({ length: 10 }, (_, i) => ({ name: `media/${i}-${'a'.repeat(29_000)}` })),
  }), oversized);
  await reject(docx(word(heading + `<!--${'a'.repeat(12 * 1024 * 1024)}-->`)), oversized);
  await reject(docx(word(heading + p('é'.repeat(256 * 1024 + 1)))), oversized);
  await reject(docx(word(heading + p('a'.repeat(100_000))), { document: { size: 128 } }), invalid);
});
