import type { QueryExecutor } from '../auth/identity-store';
import { parseStoredObjectivePractice, saveSectionConversation } from './module-objective-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type RevisionResult<T> = { status: 'ok'; value: T } | { status: 'not-found' | 'invalid-input' | 'unavailable' };
export interface ModuleRevision { id: string; predecessorId: string; title: string }
export interface RevisionExecutor extends QueryExecutor {
  withTransaction<T>(callback: (tx: QueryExecutor) => Promise<T>): Promise<T>;
}

const notFound = { status: 'not-found' } as const;
const invalid = { status: 'invalid-input' } as const;
const unavailable = { status: 'unavailable' } as const;
const validUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** Storage-only copy-on-write revisions. Callers must authorize the teacher identity. */
export class ModuleRevisionStore {
  constructor(private readonly executor: RevisionExecutor) {}

  async createDraft(teacherId: string, predecessorId: string): Promise<RevisionResult<ModuleRevision>> {
    if (!validUuid(teacherId) || !validUuid(predecessorId)) return invalid;
    try {
      return await this.executor.withTransaction(async tx => {
        const { rows: [predecessor] } = await tx.query(
          `SELECT id, title FROM lingualoop_modules
           WHERE id = $1 AND teacher_id = $2 AND state = 'published' FOR UPDATE`,
          [predecessorId, teacherId]);
        if (!predecessor) return notFound;
        const parent = predecessor as { id?: unknown; title?: unknown };
        if (!validUuid(parent.id) || typeof parent.title !== 'string') throw new Error();
        const { rows: [existing] } = await tx.query(
          `SELECT id, state FROM lingualoop_modules WHERE revision_of = $1 AND teacher_id = $2 FOR UPDATE`,
          [predecessorId, teacherId]);
        if (existing) {
          const { id, state } = existing as { id?: unknown; state?: unknown };
          if (!validUuid(id)) throw new Error();
          if (state !== 'draft') return notFound;
          return { status: 'ok', value: { id, predecessorId, title: parent.title } };
        }
        const { rows: [draft] } = await tx.query(
          `INSERT INTO lingualoop_modules (teacher_id, title, revision_of)
           VALUES ($1, $2, $3) RETURNING id`, [teacherId, parent.title, predecessorId]);
        const draftId = (draft as { id?: unknown } | undefined)?.id;
        if (!validUuid(draftId)) throw new Error();
        const { rows: sections } = await tx.query(
          `SELECT section_id, title, position, objective_practice FROM lingualoop_module_sections
           WHERE module_id = $1 ORDER BY position`, [predecessorId]);
        for (const raw of sections) {
          const section = raw as { section_id?: unknown; title?: unknown; position?: unknown; objective_practice?: unknown };
          if (typeof section.section_id !== 'string' || typeof section.title !== 'string' || !Number.isSafeInteger(section.position)) throw new Error();
          await tx.query(`INSERT INTO lingualoop_module_sections (module_id, section_id, title, position)
            VALUES ($1, $2, $3, $4)`, [draftId, section.section_id, section.title, section.position]);
          if (section.objective_practice != null) {
            const content = parseStoredObjectivePractice(section.objective_practice);
            await tx.query(`UPDATE lingualoop_module_sections SET objective_practice = $3::jsonb WHERE module_id = $1 AND section_id = $2`,
              [draftId, section.section_id, JSON.stringify(content)]);
            await saveSectionConversation(tx, teacherId, draftId, section.section_id, section.title, content);
          }
          const { rows: activities } = await tx.query(
            `SELECT id, position, type, payload FROM lingualoop_module_activities
             WHERE module_id = $1 AND section_id = $2 AND type NOT IN ('look-write', 'retired-look-write', 'reveal-card') ORDER BY position`,
            [predecessorId, section.section_id]);
          for (const rawActivity of activities) {
            const activity = rawActivity as { id?: unknown; position?: unknown; type?: unknown; payload?: unknown };
            if (!validUuid(activity.id) || !Number.isSafeInteger(activity.position) || typeof activity.type !== 'string') throw new Error();
            const { rows: [copied] } = await tx.query(
              `INSERT INTO lingualoop_module_activities (module_id, section_id, position, type, payload)
               VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`,
              [draftId, section.section_id, activity.position, activity.type, JSON.stringify(activity.payload)]);
            const newActivityId = (copied as { id?: unknown } | undefined)?.id;
            if (!validUuid(newActivityId)) throw new Error();
            await tx.query(`INSERT INTO lingualoop_module_visuals (activity_id, target, mime, bytes)
              SELECT $1, target, mime, bytes FROM lingualoop_module_visuals WHERE activity_id = $2`,
              [newActivityId, activity.id]);
          }
        }
        return { status: 'ok', value: { id: draftId, predecessorId, title: parent.title } };
      });
    } catch { return unavailable; }
  }

  /** Publish only the draft revision; catalog selection is intentionally owned by the service. */
  async publish(teacherId: string, revisionId: string): Promise<RevisionResult<{ id: string; predecessorId: string }>> {
    if (!validUuid(teacherId) || !validUuid(revisionId)) return invalid;
    try {
      return await this.executor.withTransaction(async tx => {
        const { rows: [row] } = await tx.query(
          `SELECT id, revision_of FROM lingualoop_modules
           WHERE id = $1 AND teacher_id = $2 AND state = 'draft' AND revision_of IS NOT NULL FOR UPDATE`,
          [revisionId, teacherId]);
        if (!row) return notFound;
        const predecessorId = (row as { revision_of?: unknown }).revision_of;
        if (!validUuid(predecessorId)) throw new Error();
        await tx.query(`UPDATE lingualoop_modules SET state = 'published', published_at = now()
          WHERE id = $1 AND teacher_id = $2 AND state = 'draft'`, [revisionId, teacherId]);
        return { status: 'ok', value: { id: revisionId, predecessorId } };
      });
    } catch { return unavailable; }
  }

  /** Delete one activity from an owned draft only; attempts intentionally make deletion fail. */
  async removeDraftActivity(teacherId: string, draftId: string, activityId: string): Promise<RevisionResult<{ id: string }>> {
    if (!validUuid(teacherId) || !validUuid(draftId) || !validUuid(activityId)) return invalid;
    try {
      return await this.executor.withTransaction(async tx => {
        const { rows: [module] } = await tx.query(
          `SELECT id FROM lingualoop_modules WHERE id = $1 AND teacher_id = $2 AND state = 'draft' FOR UPDATE`,
          [draftId, teacherId]);
        if (!module) return notFound;
        const { rows: [activity] } = await tx.query(
          `SELECT id FROM lingualoop_module_activities WHERE id = $1 AND module_id = $2 FOR UPDATE`,
          [activityId, draftId]);
        if (!activity) return notFound;
        await tx.query('DELETE FROM lingualoop_module_visuals WHERE activity_id = $1', [activityId]);
        await tx.query('DELETE FROM lingualoop_module_activities WHERE id = $1 AND module_id = $2', [activityId, draftId]);
        return { status: 'ok', value: { id: activityId } };
      });
    } catch { return unavailable; }
  }
}
