import { crc32 } from 'node:zlib';
import { SaxesParser, type SaxesTagNS } from 'saxes';
import { fromBufferPromise, type Entry, type ZipFile } from 'yauzl';

const LIMITS = {
  uploadBytes: 16 * 1024 * 1024,
  entries: 512,
  centralDirectoryBytes: 256 * 1024,
  manifestBytes: 128 * 1024,
  // Allow headroom above the 8.4 MB Unit 5 XML while bounding inflation
  // independently of the upload and extracted text limits.
  documentBytes: 12 * 1024 * 1024,
  textBytes: 512 * 1024,
  xmlDepth: 128,
};

const MANIFEST = '[Content_Types].xml';
const DOCUMENT = 'word/document.xml';
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const DOCX_MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const WORD_NS = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);

class DocxSizeError extends Error {
  constructor() {
    super('The DOCX exceeds the permitted size or complexity.');
  }
}

function invalidDocx(): Error {
  return new Error('The file is not a valid supported DOCX document.');
}

async function locateParts(zip: ZipFile): Promise<{ manifest: Entry; document: Entry }> {
  if (zip.entryCount > LIMITS.entries) throw new DocxSizeError();
  const names = new Set<string>();
  let centralBytes = 0;
  let manifest: Entry | undefined;
  let document: Entry | undefined;
  for await (const entry of zip.eachEntry()) {
    centralBytes += 46 + entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength;
    if (names.size >= LIMITS.entries || centralBytes > LIMITS.centralDirectoryBytes) {
      throw new DocxSizeError();
    }
    const part = entry.fileName.toLowerCase();
    // Permit only deflate options, data descriptors and UTF-8 names in the flags.
    if (!entry.canDecodeFileData() || (entry.generalPurposeBitFlag & ~0x080e) !== 0 ||
        entry.fileName.includes('\0') || names.has(part) ||
        entry.relativeOffsetOfLocalHeader + 30 + entry.compressedSize > zip.fileSize) {
      throw invalidDocx();
    }
    names.add(part);
    if (entry.fileName === MANIFEST) manifest = entry;
    if (entry.fileName === DOCUMENT) document = entry;
  }
  if (!manifest || !document) throw invalidDocx();
  return { manifest, document };
}

async function readPart(zip: ZipFile, entry: Entry, maxBytes: number): Promise<Buffer> {
  if (entry.uncompressedSize > maxBytes) throw new DocxSizeError();
  const stream = await zip.openReadStreamPromise(entry);
  const chunks: Buffer[] = [];
  let total = 0;
  let checksum = 0;
  try {
    for await (const chunk of stream) {
      total += chunk.length;
      if (total > maxBytes) throw new DocxSizeError();
      checksum = crc32(chunk, checksum);
      chunks.push(chunk);
    }
  } finally {
    stream.destroy();
  }
  if (total !== entry.uncompressedSize || checksum !== entry.crc32) throw invalidDocx();
  return Buffer.concat(chunks, total);
}

type XmlHandlers = {
  open: (tag: SaxesTagNS, parent: SaxesTagNS | undefined, depth: number) => void;
  close?: (tag: SaxesTagNS, depth: number) => void;
  text?: (text: string) => void;
};

function readXml(bytes: Buffer, handlers: XmlHandlers): void {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const xml = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  const tags: SaxesTagNS[] = [];
  const parser = new SaxesParser({ xmlns: true });
  parser.on('xmldecl', (declaration) => {
    const declared = declaration.encoding?.toLowerCase();
    if (declared && declared !== encoding && !(declared === 'utf-16' && encoding !== 'utf-8')) {
      throw invalidDocx();
    }
  });
  parser.on('doctype', () => { throw invalidDocx(); });
  parser.on('error', () => { throw invalidDocx(); });
  parser.on('opentag', (tag) => {
    if (tags.length >= LIMITS.xmlDepth) throw new DocxSizeError();
    handlers.open(tag, tags.at(-1), tags.length + 1);
    tags.push(tag);
  });
  parser.on('closetag', (tag) => {
    handlers.close?.(tag, tags.length);
    tags.pop();
  });
  if (handlers.text) {
    parser.on('text', handlers.text);
    parser.on('cdata', handlers.text);
  }
  parser.write(xml).close();
}

function validateManifest(bytes: Buffer): void {
  let mainFound = false;
  readXml(bytes, {
    open(tag, _parent, depth) {
      if (depth === 1 && (tag.uri !== CONTENT_TYPES_NS || tag.local !== 'Types')) throw invalidDocx();
      if (depth === 2 && tag.uri === CONTENT_TYPES_NS && tag.local === 'Override') {
        const part = tag.attributes.PartName?.value;
        if (part?.toLowerCase() === `/${DOCUMENT}`) {
          if (mainFound || part !== `/${DOCUMENT}` || tag.attributes.ContentType?.value !== DOCX_MAIN_TYPE) {
            throw invalidDocx();
          }
          mainFound = true;
        }
      }
    },
  });
  if (!mainFound) throw invalidDocx();
}

type Paragraph = { text: string; hasHeadingStyle: boolean };

function documentParagraphs(bytes: Buffer): Paragraph[] {
  let namespace: string;
  let bodyFound = false;
  let inBody = false;
  let textDepth = 0;
  let textBytes = 0;
  const paragraphs: { chunks: string[]; hasHeadingStyle: boolean }[] = [];
  const active: { depth: number; paragraph: (typeof paragraphs)[number] }[] = [];
  const append = (text: string) => {
    textBytes += Buffer.byteLength(text);
    if (textBytes > LIMITS.textBytes) throw new DocxSizeError();
    active.at(-1)?.paragraph.chunks.push(text);
  };

  readXml(bytes, {
    open(tag, parent, depth) {
      if (depth === 1) {
        if (tag.local !== 'document' || !WORD_NS.has(tag.uri)) throw invalidDocx();
        namespace = tag.uri;
      }
      if (tag.uri !== namespace) return;
      if (depth === 2 && tag.local === 'body') {
        if (bodyFound) throw invalidDocx();
        bodyFound = inBody = true;
      }
      if (!inBody) return;
      if (tag.local === 'p') {
        append('\n'); // Account for paragraph separators in the text budget.
        const paragraph = { chunks: [], hasHeadingStyle: false };
        paragraphs.push(paragraph);
        active.push({ depth, paragraph });
      } else {
        const current = active.at(-1);
        if (!current || parent?.uri !== namespace) return;
        if (tag.local === 'pStyle' && parent.local === 'pPr' && depth === current.depth + 2) {
          const style = Object.values(tag.attributes).find((attribute) =>
            attribute.uri === namespace && attribute.local === 'val');
          current.paragraph.hasHeadingStyle = /^Heading[1-9]$/i.test(style?.value ?? '');
        } else if (parent.local === 'r') {
          if (tag.local === 't') textDepth = depth;
          if (tag.local === 'tab') append(' ');
          if (tag.local === 'br' || tag.local === 'cr') append('\n');
        }
      }
    },
    text(text) {
      if (textDepth) append(text);
    },
    close(_tag, depth) {
      if (depth === textDepth) textDepth = 0;
      if (depth === active.at(-1)?.depth) active.pop();
      if (depth === 2) inBody = false;
    },
  });
  if (!bodyFound) throw invalidDocx();
  return paragraphs.map(({ chunks, hasHeadingStyle }) => ({
    text: chunks.join('').replace(/[^\S\n]+/gu, ' ').trim(),
    hasHeadingStyle,
  })).filter(({ text }) => text.length > 0);
}

type SectionObjective = { mode: 'speaking' | 'writing' | 'general'; text: string };
type Section = { id: string; title: string; text: string; objective?: SectionObjective };
type ModuleDocx = { title: string; sections: Section[] };

function readSectionObjective(body: string[]): SectionObjective | undefined {
  // Course overviews usually place a can-do statement immediately under the
  // heading. Do not promote exercise instructions deeper in the section.
  const lines = body.slice(0, 6).flatMap(paragraph => paragraph.split('\n')).map(line => line.trim()).filter(Boolean);
  const explicit = /^(?:(?:learning|lesson) objective|objective|can-do statement)\s*[:–—-]\s*/iu;
  const canDo = /^(?:I can|Students (?:can|will be able to))\s+/iu;
  const firstLabeled = lines.find(line => explicit.test(line));
  const text = (firstLabeled ?? lines[0])?.replace(explicit, '');
  if (!text || text.length > 300) return;
  const action = text.replace(canDo, '');
  if (/^(?:talk|ask|discuss|speak|interview|have (?:a|an) (?:conversation|discussion))\b/iu.test(action)) return { mode: 'speaking', text };
  if (/^(?:write|compose|draft|produce a written)\b/iu.test(action)) return { mode: 'writing', text };
  if (firstLabeled || canDo.test(text)) return { mode: 'general', text };
}

function recognizeSections(paragraphs: Paragraph[]): ModuleDocx {
  const unitHeading = /^(?:unit|module|lesson) (\d{1,4})(?![\d.])\b.*$/iu;
  // Require an initial capital for unstyled titles to avoid decimal prose.
  const sectionHeading = /^(\d{1,4})\.(\d{1,3})(?:[.):]| *[–—-])? +([“"'‘(]*([\p{Lu}\p{Lt}\p{Lo}\p{Ll}]).{0,238})$/u;
  const winners = new Map<string, Section>();
  let active: { id: string; title: string; body: string[] } | undefined;
  let moduleId: string | undefined;
  let title: string | undefined;

  const finish = () => {
    if (!active) return;
    const text = active.body.join('\n');
    const previous = winners.get(active.id);
    // Detailed blocks follow their overview. Replace an earlier block only
    // when the later occurrence actually has body text; never combine blocks.
    const objective = previous?.objective ?? readSectionObjective(active.body);
    if (!previous || text) {
      winners.set(active.id, { id: active.id, title: active.title, text, ...(objective ? { objective } : {}) });
    }
    active = undefined;
  };

  for (const { text, hasHeadingStyle } of paragraphs) {
    const label = text.replace(/\s+/gu, ' ');
    const unit = unitHeading.exec(label);
    if (unit && label.length <= 240) {
      if (!moduleId) {
        moduleId = unit[1];
        title = label;
      }
      finish();
      continue;
    }
    const section = sectionHeading.exec(label);
    if (section && (hasHeadingStyle || !/\p{Ll}/u.test(section[4]))) {
      finish();
      const [, unitId, itemId, itemTitle] = section;
      moduleId ??= unitId;
      if (unitId === moduleId) active = { id: `${unitId}.${itemId}`, title: itemTitle, body: [] };
    } else {
      active?.body.push(text);
    }
  }
  finish();
  if (!winners.size) throw new Error('No numbered sections were found in the DOCX.');
  return { title: title ?? `Unit ${moduleId}`, sections: [...winners.values()] };
}

export async function parseModuleDocx(bytes: Buffer): Promise<ModuleDocx> {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw invalidDocx();
  if (bytes.length > LIMITS.uploadBytes) throw new DocxSizeError();
  let zip: ZipFile | undefined;
  let paragraphs: Paragraph[];
  try {
    // Only these two package parts are opened; no relationships or other parts
    // are resolved. Uploaded data always stays in memory.
    zip = await fromBufferPromise(bytes, {
      autoClose: false, lazyEntries: true, validateEntrySizes: true, strictFileNames: true,
    });
    const { manifest, document } = await locateParts(zip);
    validateManifest(await readPart(zip, manifest, LIMITS.manifestBytes));
    paragraphs = documentParagraphs(await readPart(zip, document, LIMITS.documentBytes));
  } catch (error) {
    if (error instanceof DocxSizeError) throw error;
    // ZIP and XML library errors may contain attacker-controlled file contents.
    throw invalidDocx();
  } finally {
    zip?.close();
  }
  return recognizeSections(paragraphs);
}
