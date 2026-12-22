import {
  MODULE_ACTIVITY_LIMITS as limits, MODULE_ACTIVITY_TYPES, normalizeModuleActivityAnswer,
  type GeneratedModuleActivitySection, type ModuleActivity, type ModuleActivityProvider,
  type ModuleActivityProviderInput, type ModuleActivitySectionRequest, type ModuleActivitySlot,
} from './module-activity-contract';

const messages = {
  'invalid-input': 'The module activity request is invalid.',
  'invalid-output': 'The module activity provider returned invalid activities.',
  unavailable: 'Module activity generation is unavailable.',
} as const;

export class ModuleActivityGenerationError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = 'ModuleActivityGenerationError';
  }
}

function fail(code: keyof typeof messages): never { throw new ModuleActivityGenerationError(code); }

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  return value as Record<string, unknown>;
}

function fields(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  const object = record(value);
  return object && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key))
    ? object : undefined;
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value.trim().length !== 0;
}

const sourceControls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cf}\p{Cs}]/u;
const typeSet = new Set<string>(MODULE_ACTIVITY_TYPES);

function plan(requests: unknown): ModuleActivityProviderInput[] {
  if (!Array.isArray(requests) || requests.length > limits.sections) fail('invalid-input');
  const seen = new Set<string>();
  const batch: ModuleActivityProviderInput[] = [];
  let total = 0;
  let totalSource = 0;
  for (const request of requests) {
    const item = fields(request, ['source', 'counts']);
    const source = fields(item?.source, ['id', 'title', 'text']);
    const counts = record(item?.counts);
    if (!source || !counts) fail('invalid-input');
    const { id, title, text } = source;
    if (typeof id !== 'string' || id.length > limits.sectionIdChars || !/^[a-z0-9][a-z0-9._-]*$/i.test(id) || seen.has(id) ||
        !boundedText(title, limits.titleChars) || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(title) ||
        !boundedText(text, limits.sourceChars) || sourceControls.test(text)) fail('invalid-input');
    seen.add(id);
    totalSource += text.length;
    if (totalSource > limits.totalSourceChars) fail('invalid-input');
    for (const [type, count] of Object.entries(counts)) {
      if (!typeSet.has(type) || typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > limits.perType) {
        fail('invalid-input');
      }
    }
    const slots: Readonly<ModuleActivitySlot>[] = [];
    for (const type of MODULE_ACTIVITY_TYPES) {
      const count = Object.hasOwn(counts, type) ? counts[type] as number : 0;
      for (let ordinal = 1; ordinal <= count; ordinal++) {
        slots.push(Object.freeze({ id: `${id}:${type}:${ordinal}`, type }));
      }
    }
    total += slots.length;
    if (slots.length > limits.perSection || total > limits.perRun) fail('invalid-input');
    if (slots.length) batch.push(Object.freeze({ sectionId: id, title, sourceText: text, slots: Object.freeze(slots) }));
  }
  return batch;
}

// Reject markup and address-like strings; consuming UIs must still render these fields as text.
const unsafeText = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>`]|[!*_~]{2}|!?\[[^\]]*\]\s*[([]|^\s*(?:#{1,6}\s|[-*+]\s)|&(?:#\w+|[a-z]+);|(?:\b(?:https?|ftp|file|data|javascript|mailto|tel|blob|vbscript):|:\/\/|www\.|\/\/\S|\\\\\S)|\b[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.[\p{L}]{2,}(?![\p{L}\d])/iu;

function plain(value: unknown, max: number, blank = false): string {
  if (!boundedText(value, max) || !/[\p{L}\p{N}]/u.test(value) ||
      unsafeText.test(blank ? value.replace('___', 'blank') : value)) fail('invalid-output');
  return value.trim();
}

function imageConcept(value: unknown): string {
  const concept = plain(value, 180);
  // Enforce visual-description shape locally; the provider is instructed to write it in English.
  if (!/^[a-z0-9][a-z0-9 ,.'’&()\-]*$/i.test(concept) || (concept.match(/[a-z]+/gi)?.length ?? 0) < 2) fail('invalid-output');
  return concept;
}

function array(value: unknown, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail('invalid-output');
  return Array.from(value);
}

function unique(values: string[]): void {
  if (values.some(value => !/[\p{L}\p{N}]/u.test(value)) || new Set(values).size !== values.length) fail('invalid-output');
}

function answers(value: unknown): string[] {
  const normalized = array(value, 1, 5).map(item => normalizeModuleActivityAnswer(plain(item, 220)));
  unique(normalized);
  return normalized;
}

/** Check bounded plain text for direct disclosure, not ordinary occurrences of answer words. */
function revealsAnswer(prompt: string, answer: string): boolean {
  const question = normalizeModuleActivityAnswer(prompt);
  const key = normalizeModuleActivityAnswer(answer);
  if (question === key) return true;
  const labels = /(?:^|[^\p{L}\p{N}])(?:the )?(?:correct )?answer(?: *[:=–—-] *| is )/gu;
  for (const label of question.matchAll(labels)) {
    const following = question.slice(label.index + label[0].length).replace(/^["'“‘]\s*/u, '');
    if (following === key || (following.startsWith(key) && /^[.!?;,"'”’)\]]/u.test(following.slice(key.length)))) return true;
  }
  return false;
}

const commonKeys = ['id', 'type', 'prompt', 'imageConcept', 'evidence'];
const typeKeys = {
  'match-pictures-words': ['pairs'], 'build-sentence': ['tokens'], 'fill-blank': ['sentence', 'acceptedAnswers'],
  'read-choose': ['passage', 'options', 'correctIndex'], 'listen-decide': ['readAloud', 'statement', 'correctAnswer'],
  'reveal-card': ['answer'], 'look-write': ['acceptedAnswers'],
} satisfies Record<ModuleActivitySlot['type'], string[]>;

function decodeActivity(raw: unknown, { id, type }: ModuleActivitySlot, sourceText: string): ModuleActivity {
  const value = fields(raw, [...commonKeys, ...typeKeys[type]]);
  if (!value || value.id !== id || value.type !== type) fail('invalid-output');
  const evidence = plain(value.evidence, 450);
  if (!sourceText.includes(evidence)) fail('invalid-output');
  const common = { id, evidence, imageConcept: imageConcept(value.imageConcept), prompt: plain(value.prompt, 300) };
  switch (type) {
    case 'match-pictures-words': {
      const pairs = array(value.pairs, 2, 6).map(rawPair => {
        const pair = fields(rawPair, ['word', 'imageConcept']);
        if (!pair) fail('invalid-output');
        return { word: plain(pair.word, 60), imageConcept: imageConcept(pair.imageConcept) };
      });
      unique(pairs.map(pair => normalizeModuleActivityAnswer(pair.word)));
      unique(pairs.map(pair => normalizeModuleActivityAnswer(pair.imageConcept)));
      return { ...common, type, pairs };
    }
    case 'build-sentence': {
      const tokens = array(value.tokens, 2, 24).map(token => plain(token, 40));
      if (tokens.some(token => /\s/u.test(token) || !/[\p{L}\p{N}]/u.test(token)) || new Set(tokens).size < 2) fail('invalid-output');
      return { ...common, type, tokens };
    }
    case 'fill-blank': {
      const sentence = plain(value.sentence, 400, true);
      if (!sentence.includes('___') || sentence.replace('___', '').includes('_') || !/\p{L}/u.test(sentence)) fail('invalid-output');
      return { ...common, type, sentence, acceptedAnswers: answers(value.acceptedAnswers) };
    }
    case 'read-choose': {
      const options = array(value.options, 2, 5).map(option => plain(option, 160));
      unique(options.map(normalizeModuleActivityAnswer));
      const { correctIndex } = value;
      if (typeof correctIndex !== 'number' || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) fail('invalid-output');
      return { ...common, type, passage: plain(value.passage, 650), options, correctIndex };
    }
    case 'listen-decide': {
      const { correctAnswer } = value;
      if (typeof correctAnswer !== 'boolean') fail('invalid-output');
      return { ...common, type, readAloud: plain(value.readAloud, 650), statement: plain(value.statement, 300), correctAnswer };
    }
    case 'reveal-card': {
      const answer = plain(value.answer, 400);
      if (revealsAnswer(common.prompt, answer)) fail('invalid-output');
      return { ...common, type, answer };
    }
    case 'look-write': return { ...common, type, acceptedAnswers: answers(value.acceptedAnswers) };
  }
}

function decodeSection(input: ModuleActivityProviderInput, raw: unknown): GeneratedModuleActivitySection {
  const value = fields(raw, ['sectionId', 'activities']);
  if (value?.sectionId !== input.sectionId) fail('invalid-output');
  const rows = array(value.activities, input.slots.length, input.slots.length);
  const slots = new Map(input.slots.map(slot => [slot.id, slot]));
  const activities = new Map<string, ModuleActivity>();
  for (const row of rows) {
    const id = record(row)?.id;
    const slot = typeof id === 'string' ? slots.get(id) : undefined;
    if (!slot || activities.has(slot.id)) fail('invalid-output');
    activities.set(slot.id, decodeActivity(row, slot, input.sourceText));
  }
  return { sectionId: input.sectionId, activities: input.slots.map(slot => activities.get(slot.id)!) };
}

/** Reject even when an injected client ignores cancellation. Signal abort cancels cooperating clients. */
export async function withinModuleActivityDeadline<T>(
  ms: number, run: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  if (parent?.aborted || ms <= 0) fail('unavailable');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expire: () => void = () => {};
  const deadline = new Promise<never>((_, reject) => {
    expire = () => {
      reject(new ModuleActivityGenerationError('unavailable'));
      controller.abort();
    };
    timer = setTimeout(expire, ms);
  });
  parent?.addEventListener('abort', expire, { once: true });
  try {
    return await Promise.race([deadline, Promise.resolve().then(() => run(controller.signal))]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', expire);
  }
}

/** Plan the whole run first and expose no partial output; callers own persistence and image assets. */
export async function generateModuleActivities(
  requests: readonly ModuleActivitySectionRequest[], provider?: ModuleActivityProvider,
  settings?: import('./module-activity-contract').ModuleActivityGenerationSettings,
): Promise<GeneratedModuleActivitySection[]> {
  let batch: ModuleActivityProviderInput[];
  try { batch = plan(requests).map(item => settings ? { ...item, settings } : item); } catch { fail('invalid-input'); }
  if (batch.length === 0) return [];
  if (!provider) fail('unavailable');
  const end = performance.now() + limits.runMs;
  const result: GeneratedModuleActivitySection[] = [];
  for (const item of batch) {
    let raw: unknown;
    try {
      raw = await withinModuleActivityDeadline(Math.min(limits.callMs, end - performance.now()),
        signal => provider.generate(item, signal));
    } catch { fail('unavailable'); }
    try { result.push(decodeSection(item, raw)); } catch { fail('invalid-output'); }
    if (performance.now() >= end) fail('unavailable');
  }
  return result;
}
