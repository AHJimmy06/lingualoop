const { crc32, deflateRawSync } = require('node:zlib');

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const contentTypes = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
  + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
  + '</Types>';

const word = (body, ns = wordNamespace) =>
  `<?xml version="1.0"?><w:document xmlns:w="${ns}"><w:body>${body}</w:body></w:document>`;
const paragraph = (...runs) =>
  '<w:p>' + runs.map((run) => `<w:r><w:t xml:space="preserve">${run}</w:t></w:r>`).join('') + '</w:p>';

// In-memory ZIP fixture writer (stored/deflate only). Header overrides let us
// exercise validation without any network, Office install, or fixture files.
function zip(entries) {
  const localParts = [];
  const records = [];
  let offset = 0;
  for (const { name, data = '', method = 0, flags = 0, size, crc } of entries) {
    const filename = Buffer.from(name);
    const bytes = Buffer.from(data);
    const compressed = method === 8 ? deflateRawSync(bytes) : bytes;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc ?? crc32(bytes), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(size ?? bytes.length, 22);
    local.writeUInt16LE(filename.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    local.copy(record, 6, 4, 28);
    record.writeUInt32LE(offset, 42);
    localParts.push(local, filename, compressed);
    records.push(record, filename);
    offset += local.length + filename.length + compressed.length;
  }
  const directory = Buffer.concat(records);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, directory, end]);
}

function docx(xml, { document = {}, manifest = contentTypes, extra = [] } = {}) {
  return zip([
    { name: '[Content_Types].xml', data: manifest },
    { name: 'word/document.xml', data: xml, method: 8, ...document },
    ...extra,
  ]);
}

module.exports = { zip, docx, word, paragraph };
