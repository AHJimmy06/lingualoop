export const MODULE_ACTIVITY_TYPES = [
  'match-pictures-words', 'build-sentence', 'fill-blank', 'read-choose',
  'listen-decide', 'reveal-card', 'look-write',
] as const;
export type ModuleActivityType = typeof MODULE_ACTIVITY_TYPES[number];
export type ModuleActivityCounts = Partial<Record<ModuleActivityType, number>>;

export const MODULE_ACTIVITY_LIMITS = {
  sections: 16, sectionIdChars: 80, titleChars: 200, sourceChars: 12_000, totalSourceChars: 64_000,
  perType: 5, perSection: 12, perRun: 48, callMs: 15_000, runMs: 60_000,
  outputChars: 48_000, outputTokens: 12_000,
} as const;

export interface ModuleActivitySource { id: string; title: string; text: string }
/** Omitted counts and explicit zero both request no activities of that type. */
export interface ModuleActivitySectionRequest { source: ModuleActivitySource; counts: ModuleActivityCounts }

interface ActivityData {
  'match-pictures-words': { pairs: { word: string; imageConcept: string }[] };
  /** Ordered answer tokens; shuffle a copy for learner presentation. */
  'build-sentence': { tokens: string[] };
  /** `sentence` contains one `___` placeholder. */
  'fill-blank': { sentence: string; acceptedAnswers: string[] };
  'read-choose': { passage: string; options: string[]; correctIndex: number };
  'listen-decide': { readAloud: string; statement: string; correctAnswer: boolean };
  'reveal-card': { answer: string };
  'look-write': { acceptedAnswers: string[] };
}
export interface ModuleActivitySlot { id: string; type: ModuleActivityType }

/** Internal authoring output: do not send evidence or answer keys to the learner as prompts. */
export type ModuleActivity = {
  [T in ModuleActivityType]: {
    id: string;
    type: T;
    prompt: string;
    /** Verbatim section excerpt for grounding, not necessarily the learner-facing passage. */
    evidence: string;
    /** Plain English description, not an asset, URL or alt text. Asset creation/rendering is separate. */
    imageConcept: string;
  } & ActivityData[T];
}[ModuleActivityType];
export interface GeneratedModuleActivitySection { sectionId: string; activities: ModuleActivity[] }

export interface ModuleActivityProviderInput {
  readonly sectionId: string;
  readonly title: string;
  readonly sourceText: string;
  readonly slots: readonly Readonly<ModuleActivitySlot>[];
  readonly settings?: ModuleActivityGenerationSettings;
}
export interface ModuleActivityGenerationSettings { difficulty: 'easy' | 'medium' | 'hard'; englishLevel: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' }
export interface ModuleActivityProvider {
  generate(input: ModuleActivityProviderInput, signal: AbortSignal): Promise<unknown>;
}

/** Grade open answers against normalized acceptedAnswers; don't remove meaningful internal punctuation. */
export function normalizeModuleActivityAnswer(answer: string): string {
  return answer.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ').replace(/[.!?]+$/u, '').trimEnd();
}
