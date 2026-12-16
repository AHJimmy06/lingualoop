import { parseActivityConfiguration, type ActivityConfiguration } from './activity-configuration';
import type { CoachPromptInput } from './coach-prompt';
import { practiceTopicLabel } from './practice-topic-labels';
import { getSttDiagnostic } from './fastconformer-host';
import type { SttDiagnostic } from './fastconformer-host';
import { LanguagePracticeTurnAdmissionError } from './language-practice-turn-store';
import type { PracticeTranscriptEvent } from './language-practice-turn-progress';
import type { CoachResult } from './coach-result';
import { getCoachDiagnostic, type CoachDiagnostic } from './coach-adapter';
import type { LanguagePracticeLevel, LanguagePracticeTopic, PracticeDifficulty } from './language-practice-session-store';

export const LANGUAGE_PRACTICE_MAX_FILE_SIZE_BYTES = 32 * 1024 * 1024;
export const LANGUAGE_PRACTICE_ACCEPTED_MIME_TYPES = [
  'audio/webm', 'audio/webm;codecs=opus', 'audio/ogg', 'audio/ogg;codecs=opus',
  'audio/wav', 'audio/x-wav', 'audio/mp4',
] as const;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_HISTORY_MESSAGES = 20;
const MAX_HISTORY_CONTENT = 2_000;

export type PracticeTurn = {
  id: string;
  clientTurnId: string;
  sequence: number;
  status: 'PROCESSING' | 'COMPLETED' | 'FAILED';
  leaseToken: string | null;
  transcript: string | null;
  assistantResponse: string | null;
  spanishCorrectionEvidence: string | null;
  completedAt: string | null;
};

export interface PracticeTurnStore {
  reserveTurn(ownerId: string, sessionId: string, clientTurnId: string): Promise<{ turn: PracticeTurn; replay: boolean }>;
  completeTurn(
    ownerId: string, sessionId: string, turnId: string, leaseToken: string,
    transcript: string, assistantResponse: string, spanishCorrectionEvidence: string,
  ): Promise<boolean>;
  failTurn(ownerId: string, sessionId: string, turnId: string, leaseToken: string): Promise<unknown>;
}

export interface OwnedPracticeContext {
  openingQuestion?: string;
  difficulty: PracticeDifficulty | null;
  level: LanguagePracticeLevel;
  topic: LanguagePracticeTopic;
  conversationTheme?: string | null;
  activity?: ActivityConfiguration;
  parameters?: import('./practice-catalogue').PracticeParameter[];
}

export interface PracticeTurnAudio {
  /** Input buffers are caller-owned and this service never mutates or clears them. */
  buffer: Buffer;
  mimeType: string;
}

export type PracticeTurnDiagnosticStage =
  | 'reservation'
  | 'context_history'
  | 'stt'
  | 'coach'
  | 'tts'
  | 'commit'
  | 'reread'
  | 'response_session';

export type PracticeTurnDiagnosticDetail = SttDiagnostic | CoachDiagnostic | {
  code: 'unexpected_failure'; component: 'turn'; phase: 'orchestration';
};

export interface PracticeTurnDiagnostics {
  report(stage: PracticeTurnDiagnosticStage, detail: PracticeTurnDiagnosticDetail): void;
}

export interface PracticeTurnDependencies {
  diagnostics?: PracticeTurnDiagnostics;
  turnStore: PracticeTurnStore;
  sessions: { getOwnedSession(ownerId: string, sessionId: string): Promise<OwnedPracticeContext | null> };
  /** Required owner-filtered store boundary; no empty-history default is allowed. */
  history: { getCompletedHistory(ownerId: string, sessionId: string): Promise<CoachPromptInput['history']> };
  speechToText: { transcribeBounded(buffer: Buffer, mimeType: string): Promise<string> };
  synthesis: { synthesizeLocal(text: string, language: 'en'): Promise<Buffer> };
  coach: { respond(input: CoachPromptInput): Promise<CoachResult> };
}

export type PracticeTurnResult = { turn: PracticeTurn; audioWav: Buffer | null };

export class PracticeTurnUnavailableError extends Error {
  constructor(readonly repeatResponse = false) {
    super('Language practice turn is temporarily unavailable.');
    this.name = 'PracticeTurnUnavailableError';
  }
}

/** Inert orchestration unit. All inference and persistence are explicit injected ports. */
export class LanguagePracticeTurnService {
  private readonly diagnostics: PracticeTurnDiagnostics;

  constructor(private readonly dependencies: PracticeTurnDependencies) {
    if (!dependencies?.turnStore || !dependencies.sessions || !dependencies.history ||
        !dependencies.speechToText || !dependencies.synthesis || !dependencies.coach) {
      throw new TypeError('All language-practice turn ports are required.');
    }
    this.diagnostics = dependencies.diagnostics ?? {
      report: (stage, detail) => console.error('language_practice_turn_failure', { stage, ...detail }),
    };
  }

  /** Reports a controller-owned post-service failure without exposing request or error data. */
  reportResponseSessionFailure(): void {
    this.reportDiagnostic('response_session');
  }

  async processTurn(
    ownerId: string,
    sessionId: string,
    clientTurnId: string,
    audio: PracticeTurnAudio,
    onTranscript?: (event: PracticeTranscriptEvent) => void,
  ): Promise<PracticeTurnResult> {
    validateUuid(ownerId);
    validateUuid(sessionId);
    validateUuid(clientTurnId);
    validateAudio(audio);

    let admitted: PracticeTurn | undefined;
    let completionCommitted = false;
    let stage: PracticeTurnDiagnosticStage = 'reservation';
    try {
      // Reservation is the owner check and idempotency gate; no inference/history port runs before it.
      const reservation = await this.dependencies.turnStore.reserveTurn(ownerId, sessionId, clientTurnId);
      if (reservation.replay) return { turn: reservation.turn, audioWav: null };
      admitted = reservation.turn;
      if (!admitted.leaseToken) throw new Error();

      stage = 'context_history';
      const [context, history] = await Promise.all([
        this.dependencies.sessions.getOwnedSession(ownerId, sessionId),
        this.dependencies.history.getCompletedHistory(ownerId, sessionId),
      ]);
      if (!context || !Array.isArray(history) || history.length > MAX_HISTORY_MESSAGES ||
          history.some((item) => !item || (item.role !== 'user' && item.role !== 'assistant') ||
            typeof item.content !== 'string' || item.content.length > MAX_HISTORY_CONTENT)) throw new Error();

      stage = 'stt';
      const transcript = await this.dependencies.speechToText.transcribeBounded(audio.buffer, audio.mimeType);
      const activity = parseActivityConfiguration(context.activity);
      if (activity.mode === 'single-response') {
        stage = 'commit';
        if (!await this.dependencies.turnStore.completeTurn(ownerId, sessionId, admitted.id, admitted.leaseToken, transcript,
          'Response submitted for assessment.', '')) throw new Error();
        completionCommitted = true;
        stage = 'reread';
        const persisted = await this.dependencies.turnStore.reserveTurn(ownerId, sessionId, clientTurnId);
        if (!persisted.replay || persisted.turn.status !== 'COMPLETED' || persisted.turn.id !== admitted.id) throw new Error();
        return { turn: persisted.turn, audioWav: null };
      }
      onTranscript?.({ type: 'transcript', clientTurnId, turnId: admitted.id, transcript });
      stage = 'coach';
      const coaching = await this.dependencies.coach.respond({
        context: {
          targetLanguage: { code: 'en', label: 'English' },
          topic: { code: context.topic, label: practiceTopicLabel(context.topic, context.conversationTheme) },
          source: 'practice-catalog',
        },
        ...(context.activity === undefined ? {} : { activity }),
        level: context.level,
        difficulty: context.difficulty,
        transcript,
        history,
        ...(context.openingQuestion ? { openingQuestion: context.openingQuestion } : {}),
        ...(context.parameters?.length ? { parameters: context.parameters } : {}),
      });
      stage = 'tts';
      const wav = await this.dependencies.synthesis.synthesizeLocal(coaching.assistantResponse, 'en');
      if (!Buffer.isBuffer(wav) || wav.length === 0 || wav.length > 8 * 1024 * 1024) throw new Error();
      const evidence = JSON.stringify({ correctedPhrase: coaching.correctedPhrase, feedback: coaching.feedback });
      stage = 'commit';
      const completion = await this.dependencies.turnStore.completeTurn(
        ownerId, sessionId, admitted.id, admitted.leaseToken, transcript, coaching.assistantResponse, evidence,
      );
      if (!completion) throw new Error();
      completionCommitted = true;
      // completeTurn returns only a boolean; a replayed owner-scoped read is the authoritative persisted result.
      stage = 'reread';
      const persisted = await this.dependencies.turnStore.reserveTurn(ownerId, sessionId, clientTurnId);
      const completedTurn = persisted.turn;
      if (!persisted.replay || completedTurn.status !== 'COMPLETED' || completedTurn.id !== admitted.id ||
          completedTurn.transcript !== transcript || completedTurn.assistantResponse !== coaching.assistantResponse ||
          typeof completedTurn.completedAt !== 'string' || completedTurn.completedAt.length === 0) throw new Error();
      return { turn: completedTurn, audioWav: wav };
    } catch (error) {
      if (error instanceof LanguagePracticeTurnAdmissionError) throw error;
      // Once completion committed, a failed authoritative reread must not attempt to fail/charge the turn again.
      let failureConfirmed = false;
      if (admitted?.leaseToken && !completionCommitted) {
        try {
          failureConfirmed = (await this.dependencies.turnStore.failTurn(ownerId, sessionId, admitted.id, admitted.leaseToken)) === true;
        } catch {
          // Preserve a generic error and never reveal provider or persistence details.
        }
      }
      this.reportDiagnostic(stage, error);
      throw new PracticeTurnUnavailableError(stage === 'tts' && failureConfirmed);
    }
  }

  private reportDiagnostic(stage: PracticeTurnDiagnosticStage, error?: unknown): void {
    try {
      const detail = stage === 'stt' ? getSttDiagnostic(error) : stage === 'coach' ? getCoachDiagnostic(error) : undefined;
      this.diagnostics.report(stage, detail ?? {
        code: 'unexpected_failure', component: 'turn', phase: 'orchestration',
      });
    } catch {
      // Diagnostics are best-effort and cannot change the turn result or billing outcome.
    }
  }
}

function validateUuid(value: string): void {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw new TypeError('Invalid practice turn identifier.');
}

function validateAudio(audio: PracticeTurnAudio): void {
  if (!audio || !Buffer.isBuffer(audio.buffer) || audio.buffer.length === 0 ||
      audio.buffer.length > LANGUAGE_PRACTICE_MAX_FILE_SIZE_BYTES ||
      !(LANGUAGE_PRACTICE_ACCEPTED_MIME_TYPES as readonly string[]).includes(audio.mimeType)) {
    throw new TypeError('Invalid practice audio.');
  }
}
