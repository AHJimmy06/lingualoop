import type { QueryExecutor } from '../auth/identity-store';
import { parseStoredObjectivePractice, saveSectionConversation, type StoredObjectivePractice } from './module-objective-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECTION_ID = /^[0-9]+(?:\.[0-9]+)*$/;
const ACTIVITY_FIELDS = {
  'match-pictures-words': ['pairs'],
  'build-sentence': ['tokens'],
  'fill-blank': ['sentence', 'acceptedAnswers'],
  'read-choose': ['passage', 'options', 'correctIndex'],
  'listen-decide': ['readAloud', 'statement', 'correctAnswer'],
  'reveal-card': ['answer'],
  'look-write': ['acceptedAnswers'],
} as const;

export type StoredModuleActivityType = keyof typeof ACTIVITY_FIELDS;
interface ActivityFields {
  'match-pictures-words': { pairs: { word: string; imageConcept: string }[] };
  'build-sentence': { tokens: string[] };
  'fill-blank': { sentence: string; acceptedAnswers: string[] };
  'read-choose': { passage: string; options: string[]; correctIndex: number };
  'listen-decide': { readAloud: string; statement: string; correctAnswer: boolean };
  'reveal-card': { answer: string };
  'look-write': { acceptedAnswers: string[] };
}

/** Persistable, previously validated exercise content. The adapter must omit generator slot IDs,
 * grounding evidence and all source-document metadata. Order is the caller's array order. */
export type ModuleActivityInput = {
  [K in StoredModuleActivityType]: { type: K; prompt: string; imageConcept: string } & ActivityFields[K];
}[StoredModuleActivityType];
export interface ModuleSection<T> { id: string; title: string; activities: T[]; objectivePractice?: StoredObjectivePractice; practiceId?: string }
export interface ModuleDraftInput { title: string; sections: ModuleSection<ModuleActivityInput>[] }
export type ModuleDraftAssetTarget = 'activity' | `picture-${number}`;
export interface ModuleVisual { bytes: Buffer; mime: 'image/jpeg' }
/** JPEGs already normalized by the producer. Index into the draft activity array (zero-based).
 * Matching picture targets use the learner's one-based picture IDs: picture-1, picture-2, … */
export interface ModuleDraftAssetInput extends ModuleVisual {
  sectionId: string;
  activityIndex: number;
  target: ModuleDraftAssetTarget;
}
export const MODULE_DRAFT_ASSET_LIMITS = Object.freeze({ maxCount: 48 * 33, maxBytes: 1024 * 1024, maxTotalBytes: 64 * 1024 * 1024 });
export interface ModuleActivityReference { id: string; type: StoredModuleActivityType }
/** Internal content, including answer keys and potentially solution-ordered arrays; never serialize directly to learners. */
export type StoredModuleActivity = ModuleActivityInput & { id: string };
export interface ModuleCompletion { completed: number; total: number }
export interface ModuleSectionCompletion extends ModuleCompletion { id: string; title: string }
export interface ModuleSummary {
  completion?: ModuleCompletion & { sections?: ModuleSectionCompletion[] };
  id: string;
  title: string;
  state: 'draft' | 'published';
  createdAt: string;
  publishedAt: string | null;
}
export interface ModuleDetail<T> extends ModuleSummary { sections: ModuleSection<T>[] }
export interface ModuleAttempt { id: string; activityId: string; score: number | null; createdAt: string }
export type ModuleStoreResult<T> = { status: 'ok'; value: T } | { status: 'not-found' | 'invalid-input' | 'unavailable' };
export interface ModuleStoreExecutor extends QueryExecutor {
  withTransaction<T>(callback: (tx: QueryExecutor) => Promise<T>): Promise<T>;
}

const ok = <T>(value: T): ModuleStoreResult<T> => ({ status: 'ok', value });
const notFound = { status: 'not-found' } as const;
const invalid = { status: 'invalid-input' } as const;
const unavailable = { status: 'unavailable' } as const;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function text(value: unknown, max = 12_000): value is string {
  return typeof value === 'string' && value.length <= max && !!value.trim() && !value.includes('\0');
}

function uuid(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
function sectionId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && SECTION_ID.test(value) && value === value.trim();
}
function activityType(value: unknown): value is StoredModuleActivityType {
  return typeof value === 'string' && Object.hasOwn(ACTIVITY_FIELDS, value);
}
function arrayOf(value: unknown, min: number, max: number, valid: (item: unknown) => boolean): value is unknown[] {
  return Array.isArray(value) && value.length >= min && value.length <= max && Array.from(value).every(item => valid(item));
}

// Structural persistence guard, not a replacement for the generation-side validation of exercise semantics.
function activityInput(value: unknown): value is ModuleActivityInput {
  if (!record(value) || !activityType(value.type) ||
      !exact(value, ['type', 'prompt', 'imageConcept', ...ACTIVITY_FIELDS[value.type]]) ||
      !text(value.prompt) || !text(value.imageConcept, 180)) return false;
  switch (value.type) {
    case 'match-pictures-words':
      return arrayOf(value.pairs, 2, 32, pair => exact(pair, ['word', 'imageConcept']) && text(pair.word) && text(pair.imageConcept, 180));
    case 'build-sentence': return arrayOf(value.tokens, 2, 64, textItem);
    case 'fill-blank': return text(value.sentence) && answerList(value.acceptedAnswers);
    case 'read-choose':
      return text(value.passage) && arrayOf(value.options, 2, 32, textItem) && typeof value.correctIndex === 'number' &&
        Number.isInteger(value.correctIndex) && value.correctIndex >= 0 && value.correctIndex < value.options.length;
    case 'listen-decide': return text(value.readAloud) && text(value.statement) && typeof value.correctAnswer === 'boolean';
    case 'reveal-card': return text(value.answer);
    case 'look-write': return answerList(value.acceptedAnswers);
    default: return false;
  }
}
const textItem = (value: unknown) => text(value);
const answerList = (value: unknown) => arrayOf(value, 1, 32, textItem);

function validDraft(value: unknown): value is ModuleDraftInput {
  if (!exact(value, ['title', 'sections']) || !text(value.title, 200)) return false;
  const ids = new Set<string>();
  let count = 0;
  let objectiveCount = 0;
  return arrayOf(value.sections, 1, 16, section => {
    if (!record(section) || !exact(section, Object.hasOwn(section, 'objectivePractice') ? ['id', 'title', 'activities', 'objectivePractice'] : ['id', 'title', 'activities']) ||
        !sectionId(section.id) || ids.has(section.id) ||
        !text(section.title, 200) || !arrayOf(section.activities, 0, 12, activityInput)) return false;
    if (Object.hasOwn(section, 'objectivePractice')) {
      try { parseStoredObjectivePractice(section.objectivePractice); objectiveCount++; }
      catch { return false; }
    }
    ids.add(section.id);
    count += section.activities.length;
    return count <= 48;
  }) && count + objectiveCount > 0;
}

function visualTarget(value: unknown): value is ModuleDraftAssetTarget {
  return value === 'activity' || (typeof value === 'string' && value === value.trim() &&
    /^picture-(?:[1-9]|[12][0-9]|3[0-2])$/.test(value));
}

function pictureIndex(target: ModuleDraftAssetTarget): number | null {
  return target === 'activity' ? null : Number(target.slice('picture-'.length)) - 1;
}

function jpegBytes(value: unknown): value is Buffer {
  return Buffer.isBuffer(value) && value.length > 0 && value.length <= MODULE_DRAFT_ASSET_LIMITS.maxBytes;
}

const assetSlot = (sectionId: string, activityIndex: number) => `${sectionId}:${activityIndex}`;
function prepareAssets(draft: ModuleDraftInput, assets: unknown): Map<string, Map<ModuleDraftAssetTarget, ModuleVisual>> | null {
  if (!Array.isArray(assets) || assets.length > MODULE_DRAFT_ASSET_LIMITS.maxCount) return null;
  const sections = new Map(draft.sections.map(section => [section.id, section.activities]));
  const required = draft.sections.reduce((sum, section) => sum + section.activities.reduce((count, activity) =>
    count + (activity.type === 'match-pictures-words' ? activity.pairs.length : 1), 0), 0);
  if (assets.length !== required) return null;

  const slots = new Map<string, Map<ModuleDraftAssetTarget, ModuleVisual>>();
  let totalBytes = 0;
  for (const asset of assets) {
    if (!exact(asset, ['sectionId', 'activityIndex', 'target', 'bytes', 'mime']) || typeof asset.sectionId !== 'string' ||
        typeof asset.activityIndex !== 'number' || !Number.isSafeInteger(asset.activityIndex) || asset.activityIndex < 0 ||
        !visualTarget(asset.target) || asset.mime !== 'image/jpeg' || !jpegBytes(asset.bytes)) return null;
    const activity = sections.get(asset.sectionId)?.[asset.activityIndex];
    const picture = pictureIndex(asset.target);
    if (!activity || (activity.type === 'match-pictures-words'
      ? picture === null || picture >= activity.pairs.length
      : picture !== null)) return null;
    const key = assetSlot(asset.sectionId, asset.activityIndex);
    const targets = slots.get(key) ?? new Map<ModuleDraftAssetTarget, ModuleVisual>();
    if (targets.has(asset.target)) return null;
    totalBytes += asset.bytes.length;
    if (totalBytes > MODULE_DRAFT_ASSET_LIMITS.maxTotalBytes) return null;
    targets.set(asset.target, { bytes: asset.bytes, mime: asset.mime });
    slots.set(key, targets);
  }
  // Every supplied slot is valid and unique, and the cardinality equals the required slots.
  // Snapshot buffers so the caller cannot change the validated bytes during async writes.
  for (const targets of slots.values()) for (const visual of targets.values()) visual.bytes = Buffer.from(visual.bytes);
  return slots;
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' && !(value instanceof Date)) throw new Error();
  return new Date(value).toISOString();
}

function completionCounts(input: unknown): ModuleCompletion {
  if (!record(input) || typeof input.completed !== 'number' || typeof input.total !== 'number' ||
      !Number.isSafeInteger(input.completed) || !Number.isSafeInteger(input.total) ||
      input.completed < 0 || input.completed > input.total) throw new Error();
  return { completed: input.completed, total: input.total };
}

function summary(row: unknown): ModuleSummary {
  if (!record(row) || !uuid(row.id) || !text(row.title, 200) ||
      (row.state !== 'draft' && row.state !== 'published') || (row.state === 'draft') !== (row.published_at === null)) throw new Error();
  let completion: ModuleSummary['completion'];
  if (row.completion !== undefined) {
    completion = completionCounts(row.completion);
    if (record(row.completion) && row.completion.sections !== undefined) {
      if (!Array.isArray(row.completion.sections)) throw new Error();
      completion.sections = row.completion.sections.map(section => {
        if (!record(section) || !sectionId(section.id) || !text(section.title, 200)) throw new Error();
        return { id: section.id, title: section.title, ...completionCounts(section) };
      });
    }
  }
  return { id: row.id, title: row.title, state: row.state, createdAt: timestamp(row.created_at),
    publishedAt: row.published_at === null ? null : timestamp(row.published_at), ...(completion ? { completion } : {}) };
}

function reference(row: Record<string, unknown>): ModuleActivityReference {
  if (!uuid(row.activity_id) || !activityType(row.activity_type)) throw new Error();
  return { id: row.activity_id, type: row.activity_type };
}

function privateActivity(row: Record<string, unknown>): StoredModuleActivity {
  const { id, type } = reference(row);
  if (!record(row.payload)) throw new Error();
  const input: unknown = { ...row.payload, type };
  if (!activityInput(input)) throw new Error();
  return { ...input, id };
}

function isScore(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function attempt(row: unknown): ModuleAttempt {
  if (!record(row) || typeof row.id !== 'string' || !/^[1-9][0-9]*$/.test(row.id) || !uuid(row.activity_id) || !isScore(row.score)) throw new Error();
  return { id: row.id, activityId: row.activity_id, score: row.score, createdAt: timestamp(row.created_at) };
}

const SUMMARY = 'id, title, state, created_at, published_at';

/** Persistence only. The calling service must supply verified account IDs and enforce role access.
 * Only the service applies grading and maps private exercise content into allowlisted learner DTOs. */
export class ModuleStore {
  constructor(private readonly executor: ModuleStoreExecutor) {}

  async saveDraft(teacherId: string, input: ModuleDraftInput, assets?: ModuleDraftAssetInput[]):
  Promise<ModuleStoreResult<ModuleDetail<StoredModuleActivity>>> {
    if (!uuid(teacherId) || !validDraft(input)) return invalid;
    try {
      // Keep the validated activity positions stable until each visual has its durable UUID.
      const draft = assets === undefined ? input : structuredClone(input);
      const visuals = assets === undefined ? undefined : prepareAssets(draft, assets);
      if (visuals === null) return invalid;
      return await this.executor.withTransaction(async tx => {
        const { rows: [row] } = await tx.query(`INSERT INTO lingualoop_modules (teacher_id, title)
          SELECT id, $2 FROM lingualoop_accounts WHERE id = $1 AND role = 'teacher' RETURNING ${SUMMARY}`, [teacherId, draft.title]);
        if (!row) return notFound;
        const module = summary(row);
        const sections: ModuleSection<StoredModuleActivity>[] = [];
        for (const [position, section] of draft.sections.entries()) {
          await tx.query(`INSERT INTO lingualoop_module_sections (module_id, section_id, title, position)
            VALUES ($1, $2, $3, $4)`, [module.id, section.id, section.title, position]);
          if (section.objectivePractice) await this.saveObjective(tx, teacherId, module.id, section);
          const activities: StoredModuleActivity[] = [];
          for (const [activityPosition, activity] of section.activities.entries()) {
            const { type, ...payload } = activity;
            const { rows: [inserted] } = await tx.query(`INSERT INTO lingualoop_module_activities (module_id, section_id, position, type, payload)
              VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`, [module.id, section.id, activityPosition, type, JSON.stringify(payload)]);
            if (!record(inserted) || !uuid(inserted.id)) throw new Error();
            for (const [target, visual] of visuals?.get(assetSlot(section.id, activityPosition)) ?? []) {
              await tx.query(`INSERT INTO lingualoop_module_visuals (activity_id, target, mime, bytes)
                VALUES ($1, $2, $3, $4)`, [inserted.id, target, visual.mime, visual.bytes]);
            }
            activities.push({ ...activity, id: inserted.id });
          }
          sections.push({ id: section.id, title: section.title, activities, ...(section.objectivePractice ? { objectivePractice: section.objectivePractice } : {}) });
        }
        return ok({ ...module, sections });
      });
    } catch { return unavailable; }
  }

  async listOwned(teacherId: string): Promise<ModuleStoreResult<ModuleSummary[]>> {
    if (!uuid(teacherId)) return invalid;
    return this.list(`SELECT ${SUMMARY} FROM lingualoop_modules m WHERE teacher_id = $1
      AND (state <> 'published' OR NOT EXISTS (SELECT 1 FROM lingualoop_modules successor
        WHERE successor.revision_of = m.id AND successor.state = 'published'))
      ORDER BY created_at DESC, id`, [teacherId]);
  }

  async listPublished(studentId?: string): Promise<ModuleStoreResult<ModuleSummary[]>> {
    if (studentId !== undefined && !uuid(studentId)) return invalid;
    const completion = studentId === undefined ? '' : `, (SELECT jsonb_build_object(
      'total', coalesce(sum(detail.total), 0),
      'completed', coalesce(sum(detail.completed), 0),
      'sections', coalesce(jsonb_agg(jsonb_build_object(
        'id', detail.section_id, 'title', detail.title, 'total', detail.total, 'completed', detail.completed
      ) ORDER BY detail.position), '[]'::jsonb)
      ) FROM (
        SELECT s.section_id, s.title, s.position, count(a.id) AS total,
          count(a.id) FILTER (WHERE EXISTS (
            SELECT 1 FROM lingualoop_module_attempts t WHERE t.activity_id = a.id AND t.student_id = $1
          )) AS completed
        FROM lingualoop_module_sections s
        LEFT JOIN lingualoop_module_activities a ON a.module_id = s.module_id AND a.section_id = s.section_id
          AND a.type NOT IN ('reveal-card', 'look-write', 'retired-look-write')
        WHERE s.module_id = m.id
        GROUP BY s.section_id, s.title, s.position
      ) AS detail
    ) AS completion`;
    return this.list(`SELECT ${SUMMARY}${completion} FROM lingualoop_modules m WHERE state = 'published'
      AND NOT EXISTS (SELECT 1 FROM lingualoop_modules successor
        WHERE successor.revision_of = m.id AND successor.state = 'published')
      ORDER BY published_at DESC, id`, studentId === undefined ? [] : [studentId]);
  }

  async appendDraftActivities(teacherId: string, moduleId: string, sectionsInput: ModuleSection<ModuleActivityInput>[], assets: ModuleDraftAssetInput[]):
  Promise<ModuleStoreResult<ModuleDetail<StoredModuleActivity>>> {
    const input: ModuleDraftInput = { title: 'Draft', sections: sectionsInput };
    if (!uuid(teacherId) || !uuid(moduleId) || !Array.isArray(sectionsInput) || !sectionsInput.length ||
        sectionsInput.length > 16 || !Array.isArray(assets) || !validDraft(input)) return invalid;
    const slots = prepareAssets(input, assets);
    if (!slots) return invalid;
    try {
      const result = await this.executor.withTransaction(async tx => {
        const { rows: [module] } = await tx.query(`SELECT id FROM lingualoop_modules
          WHERE id = $1 AND teacher_id = $2 AND state = 'draft' FOR UPDATE`, [moduleId, teacherId]);
        if (!module) return notFound;
        const starts = new Map<string, number>();
        let additions = 0;
        for (const section of sectionsInput) {
          const { rows: [existing] } = await tx.query(`SELECT section_id, objective_practice FROM lingualoop_module_sections
            WHERE module_id = $1 AND section_id = $2 FOR UPDATE`, [moduleId, section.id]);
          if (!existing) return invalid;
          if (section.objectivePractice && (existing as { objective_practice?: unknown }).objective_practice != null) return invalid;
          const { rows: [positionRow] } = await tx.query(`SELECT COALESCE(MAX(position) + 1, 0) AS next_position, count(*) FILTER (WHERE type <> 'retired-look-write')::int AS total
            FROM lingualoop_module_activities WHERE module_id = $1 AND section_id = $2`, [moduleId, section.id]);
          let position = Number((positionRow as { next_position?: unknown } | undefined)?.next_position);
          const currentCount = Number((positionRow as { total?: unknown } | undefined)?.total);
          if (!Number.isSafeInteger(position) || position < 0 || !Number.isSafeInteger(currentCount) || currentCount + section.activities.length > 12) return invalid;
          starts.set(section.id, position);
          additions += section.activities.length;
        }
        const { rows: [countRow] } = await tx.query("SELECT count(*)::int AS total FROM lingualoop_module_activities WHERE module_id = $1 AND type <> 'retired-look-write'", [moduleId]);
        const currentTotal = Number((countRow as { total?: unknown } | undefined)?.total);
        if (!Number.isSafeInteger(currentTotal) || currentTotal + additions > 48) return invalid;
        for (const section of sectionsInput) {
          let position = starts.get(section.id)!;
          if (section.objectivePractice) await this.saveObjective(tx, teacherId, moduleId, section);
          for (const [activityIndex, activity] of section.activities.entries()) {
            const { type, ...payload } = activity;
            const { rows: [inserted] } = await tx.query(`INSERT INTO lingualoop_module_activities
              (module_id, section_id, position, type, payload) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`,
            [moduleId, section.id, position++, type, JSON.stringify(payload)]);
            const activityId = (inserted as { id?: unknown } | undefined)?.id;
            if (!uuid(activityId)) throw new Error();
            for (const [target, visual] of slots.get(assetSlot(section.id, activityIndex)) ?? []) {
              await tx.query(`INSERT INTO lingualoop_module_visuals (activity_id, target, mime, bytes)
                VALUES ($1, $2, $3, $4)`, [activityId, target, visual.mime, visual.bytes]);
            }
          }
        }
        return ok(true);
      });
      return result.status === 'ok' ? this.getOwned(teacherId, moduleId) : result;
    } catch { return unavailable; }
  }

  private async saveObjective(tx: QueryExecutor, teacherId: string, moduleId: string, section: ModuleSection<ModuleActivityInput>) {
    const content = section.objectivePractice!;
    await tx.query(`UPDATE lingualoop_module_sections SET objective_practice = $3::jsonb WHERE module_id = $1 AND section_id = $2`,
      [moduleId, section.id, JSON.stringify(content)]);
    await saveSectionConversation(tx, teacherId, moduleId, section.id, section.title, content);
  }

  private async list(sql: string, parameters: readonly unknown[]): Promise<ModuleStoreResult<ModuleSummary[]>> {
    try { return ok((await this.executor.query(sql, parameters)).rows.map(summary)); }
    catch { return unavailable; }
  }

  async publish(teacherId: string, moduleId: string): Promise<ModuleStoreResult<ModuleSummary>> {
    if (!uuid(teacherId) || !uuid(moduleId)) return invalid;
    try {
      const { rows: [row] } = await this.executor.query(`UPDATE lingualoop_modules SET state = 'published', published_at = now()
        WHERE id = $2 AND teacher_id = $1 AND state = 'draft' RETURNING ${SUMMARY}`, [teacherId, moduleId]);
      return row ? ok(summary(row)) : notFound;
    } catch { return unavailable; }
  }

  async getOwned(teacherId: string, moduleId: string): Promise<ModuleStoreResult<ModuleDetail<StoredModuleActivity>>> {
    if (!uuid(teacherId) || !uuid(moduleId)) return invalid;
    return this.detail([moduleId, teacherId], true, privateActivity);
  }

  /** Update one owner-controlled draft activity and optional normalized image atomically. */
  async editDraftActivity(teacherId: string, moduleId: string, activityId: string, prompt: string,
    answers?: string[], image?: ModuleVisual, target: ModuleDraftAssetTarget = 'activity', correctIndex?: unknown,
    content?: { sentence?: string; passage?: string; readAloud?: string; statement?: string }):
    Promise<ModuleStoreResult<ModuleDetail<StoredModuleActivity>>> {
    if (!uuid(teacherId) || !uuid(moduleId) || !uuid(activityId) || !text(prompt) ||
        (answers !== undefined && !answerList(answers)) || (image !== undefined && !jpegBytes(image.bytes))) return invalid;
    try {
      const updated = await this.executor.withTransaction(async tx => {
        const { rows: [row] } = await tx.query(`SELECT a.type, a.payload FROM lingualoop_module_activities a
          JOIN lingualoop_modules m ON m.id = a.module_id
          WHERE m.id = $1 AND m.teacher_id = $2 AND m.state = 'draft' AND a.id = $3 FOR UPDATE`, [moduleId, teacherId, activityId]);
        if (!record(row) || !activityType(row.type) || !record(row.payload)) return notFound;
        const next: Record<string, unknown> = { ...row.payload, prompt };
        if (content !== undefined) {
          if (!record(content) || Object.keys(content).length === 0 || Object.keys(content).some(key => !['sentence', 'passage', 'readAloud', 'statement'].includes(key)) ||
              Object.values(content).some(value => !text(value))) return invalid;
          const keys = Object.keys(content);
          const allowed = row.type === 'fill-blank' ? ['sentence'] : row.type === 'read-choose' ? ['passage'] : row.type === 'listen-decide' ? ['readAloud', 'statement'] : [];
          const placeholders = typeof content.sentence === 'string' ? content.sentence.match(/_{3,}/g) : null;
          if (keys.some(key => !allowed.includes(key)) ||
              (row.type === 'fill-blank' && (placeholders?.length !== 1 || placeholders[0] !== '___'))) return invalid;
          for (const [key, value] of Object.entries(content)) next[key] = value;
        }
        if (answers !== undefined) {
          switch (row.type) {
            case 'fill-blank': case 'look-write': next.acceptedAnswers = answers; break;
            case 'reveal-card': if (answers.length !== 1) return invalid; next.answer = answers[0]; break;
            case 'match-pictures-words':
              if (answers.length !== (next.pairs as unknown[]).length) return invalid;
              next.pairs = (next.pairs as { word: string; imageConcept: string }[]).map((pair, i) => ({ ...pair, word: answers[i] })); break;
            case 'build-sentence': next.tokens = answers; break;
            case 'read-choose': if (!answers.length) return invalid; next.options = answers;
              next.correctIndex = correctIndex === undefined ? Math.min(Number(next.correctIndex), answers.length - 1) : correctIndex; break;
            case 'listen-decide': if (answers.length !== 1 || !['true', 'false'].includes(answers[0].toLowerCase())) return invalid;
              next.correctAnswer = answers[0].toLowerCase() === 'true'; break;
          }
        }
        if (image && target !== 'activity') {
          const picture = Number(target.slice('picture-'.length)) - 1;
          if (row.type !== 'match-pictures-words' || picture >= (next.pairs as unknown[]).length) return invalid;
        }
        if (!activityInput({ ...next, type: row.type })) return invalid;
        await tx.query('UPDATE lingualoop_module_activities SET payload = $1::jsonb WHERE id = $2', [JSON.stringify(next), activityId]);
        if (image) await tx.query(`INSERT INTO lingualoop_module_visuals (activity_id, target, mime, bytes) VALUES ($1, $2, 'image/jpeg', $3)
          ON CONFLICT (activity_id, target) DO UPDATE SET mime = EXCLUDED.mime, bytes = EXCLUDED.bytes`, [activityId, target, image.bytes]);
        return ok(true);
      });
      return updated.status === 'ok' ? this.getOwned(teacherId, moduleId) : updated;
    } catch { return unavailable; }
  }

  async getPublished(moduleId: string): Promise<ModuleStoreResult<ModuleDetail<ModuleActivityReference>>> {
    if (!uuid(moduleId)) return invalid;
    return this.detail([moduleId], false, reference);
  }

  /** Binary response seam; never include this result in a learner JSON projection. */
  async getPublishedVisual(moduleId: string, activityId: string, target: string): Promise<ModuleStoreResult<ModuleVisual>> {
    return this.visual(moduleId, activityId, target);
  }

  /** Owner-only binary preview, including drafts. Supply the verified teacher's ID. */
  async getOwnedVisual(teacherId: string, moduleId: string, activityId: string, target: string): Promise<ModuleStoreResult<ModuleVisual>> {
    if (!uuid(teacherId)) return invalid;
    return this.visual(moduleId, activityId, target, teacherId);
  }

  private async visual(moduleId: string, activityId: string, target: string, teacherId?: string): Promise<ModuleStoreResult<ModuleVisual>> {
    if (!uuid(moduleId) || !uuid(activityId) || !visualTarget(target)) return invalid;
    const parameters = [moduleId, activityId, target, pictureIndex(target)];
    if (teacherId !== undefined) parameters.push(teacherId);
    try {
      const { rows: [row] } = await this.executor.query(`SELECT v.bytes, v.mime FROM lingualoop_module_visuals v
        JOIN lingualoop_module_activities a ON a.id = v.activity_id
        JOIN lingualoop_modules m ON m.id = a.module_id
        WHERE m.id = $1 AND a.id = $2 AND v.target = $3 AND a.type <> 'retired-look-write' AND ${teacherId === undefined ? "m.state = 'published' AND a.type NOT IN ('reveal-card', 'look-write')" : 'm.teacher_id = $5'}
          AND (v.target = 'activity' OR (a.type = 'match-pictures-words' AND (a.payload->'pairs'->$4::integer) IS NOT NULL))`, parameters);
      if (row === undefined) return notFound;
      if (!record(row) || row.mime !== 'image/jpeg' || !jpegBytes(row.bytes)) return unavailable;
      return ok({ bytes: row.bytes, mime: row.mime });
    } catch { return unavailable; }
  }

  /** Service-only: build a fresh learner DTO by type (e.g. omit keys and shuffle solution-ordered options).
   * Never spread this result into an HTTP response. Use private fields only to grade on the server. */
  async getPublishedForService(moduleId: string): Promise<ModuleStoreResult<ModuleDetail<StoredModuleActivity>>> {
    if (!uuid(moduleId)) return invalid;
    return this.detail([moduleId], true, privateActivity);
  }

  private async detail<T>(parameters: readonly string[], includePayload: boolean, map: (row: Record<string, unknown>) => T):
  Promise<ModuleStoreResult<ModuleDetail<T>>> {
    try {
      const { rows } = await this.executor.query(`SELECT m.id, m.title, m.state, m.created_at, m.published_at,
          s.section_id, s.title AS section_title, a.id AS activity_id, a.type AS activity_type${includePayload ? ', a.payload, s.objective_practice, p.id AS practice_id' : ''}
        FROM lingualoop_modules m
        JOIN lingualoop_module_sections s ON s.module_id = m.id
        LEFT JOIN lingualoop_module_activities a ON a.module_id = s.module_id AND a.section_id = s.section_id AND a.type <> 'retired-look-write'
        ${includePayload ? 'LEFT JOIN lingualoop_practices p ON p.module_id = s.module_id AND p.module_section_id = s.section_id' : ''}
        WHERE m.id = $1 AND ${parameters.length === 2 ? 'm.teacher_id = $2' : "m.state = 'published'"}
        ORDER BY s.position, a.position`, parameters);
      if (!rows.length) return notFound;
      const sections = new Map<string, ModuleSection<T>>();
      for (const row of rows) {
        if (!record(row) || !sectionId(row.section_id) || !text(row.section_title, 200)) throw new Error();
        let section = sections.get(row.section_id);
        if (!section) {
          section = { id: row.section_id, title: row.section_title, activities: [] };
          if (row.objective_practice != null) section.objectivePractice = parseStoredObjectivePractice(row.objective_practice);
          if (row.practice_id != null) {
            if (!uuid(row.practice_id) || section.objectivePractice?.practice.mode !== 'speaking') throw new Error();
            section.practiceId = row.practice_id;
          }
          sections.set(section.id, section);
        }
        if (row.activity_id !== null) section.activities.push(map(row));
      }
      return ok({ ...summary(rows[0]), sections: [...sections.values()] });
    } catch { return unavailable; }
  }

  /** `studentId` comes from verified identity and `score` from server-side grading, never the request body. */
  async appendAttempt(studentId: string, moduleId: string, activityId: string, score: number | null = null):
  Promise<ModuleStoreResult<ModuleAttempt>> {
    if (!uuid(studentId) || !uuid(moduleId) || !uuid(activityId) || !isScore(score)) return invalid;
    try {
      const { rows: [row] } = await this.executor.query(`INSERT INTO lingualoop_module_attempts (student_id, activity_id, score)
        SELECT student.id, a.id, $4 FROM lingualoop_module_activities a
        JOIN lingualoop_modules m ON m.id = a.module_id
        JOIN lingualoop_accounts student ON student.id = $1 AND student.role = 'student'
        WHERE a.id = $2 AND m.id = $3 AND m.state = 'published'
        RETURNING id::text AS id, activity_id, score, created_at`, [studentId, activityId, moduleId, score]);
      return row ? ok(attempt(row)) : notFound;
    } catch { return unavailable; }
  }

  /** Private progress history; correlate activity IDs with ordered sections for section and unit progress. */
  async listOwnAttempts(studentId: string, moduleId: string, activityId?: string): Promise<ModuleStoreResult<ModuleAttempt[]>> {
    if (!uuid(studentId) || !uuid(moduleId) || (activityId !== undefined && !uuid(activityId))) return invalid;
    try {
      const { rows } = await this.executor.query(`SELECT t.id::text AS id, t.activity_id, t.score, t.created_at
        FROM lingualoop_module_attempts t
        JOIN lingualoop_module_activities a ON a.id = t.activity_id
        JOIN lingualoop_modules m ON m.id = a.module_id
        WHERE t.student_id = $1 AND m.id = $2 AND m.state = 'published'
          AND ($3::uuid IS NULL OR t.activity_id = $3)
        ORDER BY t.created_at, t.id`, [studentId, moduleId, activityId ?? null]);
      return ok(rows.map(attempt));
    } catch { return unavailable; }
  }
}
