import { randomUUID } from 'node:crypto';
import type { QueryExecutor } from '../auth/identity-store';
import { validatePracticeInput } from '../language-practice/practice-catalogue';
import { MODULE_SECTION_CONVERSATION_ROLE } from '../language-practice/activity-configuration';
import type { ModuleActivityGenerationSettings } from './module-activity-contract';
import { parseModuleObjectivePractice, type ModuleObjectivePractice } from './module-objective-provider';

export interface StoredObjectivePractice {
  practice: ModuleObjectivePractice;
  settings: ModuleActivityGenerationSettings;
}

export function parseObjectiveSettings(input: unknown): ModuleActivityGenerationSettings {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype || Object.keys(input).length !== 2 ||
      !Object.hasOwn(input, 'difficulty') || !Object.hasOwn(input, 'englishLevel')) throw new TypeError('Invalid objective practice settings.');
  const candidate = input as Record<string, unknown>;
  if (!['easy', 'medium', 'hard'].includes(candidate.difficulty as string) || !['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(candidate.englishLevel as string)) {
    throw new TypeError('Invalid objective practice settings.');
  }
  return { difficulty: candidate.difficulty as ModuleActivityGenerationSettings['difficulty'], englishLevel: candidate.englishLevel as ModuleActivityGenerationSettings['englishLevel'] };
}

export function parseStoredObjectivePractice(input: unknown): StoredObjectivePractice {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype || Object.keys(input).length !== 2 ||
      !Object.hasOwn(input, 'practice') || !Object.hasOwn(input, 'settings')) throw new TypeError('Invalid objective practice.');
  const row = input as Record<string, unknown>;
  return { practice: parseModuleObjectivePractice(row.practice), settings: parseObjectiveSettings(row.settings) };
}

export async function saveSectionConversation(tx: QueryExecutor, ownerId: string, moduleId: string, sectionId: string,
  title: string, content: StoredObjectivePractice): Promise<void> {
  if (content.practice.mode !== 'speaking') return;
  const input = validatePracticeInput({
    title: Array.from(title).slice(0, 60).join('').trim(),
    setup: { level: content.settings.englishLevel, difficulty: content.settings.difficulty, durationMinutes: 5 },
    parameters: [{ requirement: content.practice.prompt }, ...content.practice.vocabulary.map(({ word, definition }) => ({ requirement: `${word}: ${definition}` }))],
    activity: { mode: 'conversation', aiRole: MODULE_SECTION_CONVERSATION_ROLE, location: content.practice.prompt },
  });
  await tx.query(`INSERT INTO lingualoop_practices
    (teacher_id, module_id, module_section_id, title, conversation_theme, topic, level, duration_minutes, parameters, difficulty, activity)
    VALUES ($1, $2, $3, $4, $4, 'everyday-conversation', $5, $6, $7::jsonb, $8, $9::jsonb)`,
  [ownerId, moduleId, sectionId, input.title, input.setup.level, input.setup.durationMinutes,
    JSON.stringify(input.parameters.map(({ requirement }) => ({ id: randomUUID(), requirement }))), input.setup.difficulty, JSON.stringify(input.activity)]);
}
