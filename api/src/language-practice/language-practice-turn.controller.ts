import {
  BadRequestException,
  Body,
  Controller,
  HttpException,
  Inject,
  Param,
  Optional,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { omitOpeningQuestion } from './conversation-opening';
import { FileInterceptor } from '@nestjs/platform-express';
import type { ServerResponse } from 'node:http';
const { memoryStorage } = require('multer') as { memoryStorage: () => unknown };
import { ConfiguredVerifiedRequestGuard } from '../auth/google-auth.providers';
import { RoleGuard, Roles } from '../auth/role.guard';
import {
  LanguagePracticeSessionStore,
} from './language-practice-session-store';
import { LANGUAGE_PRACTICE_SESSION_STORE, LANGUAGE_PRACTICE_TURN_STORE } from './language-practice-session.providers';
import { LanguagePracticeTurnStore, LanguagePracticeTurnAdmissionError } from './language-practice-turn-store';
import {
  LANGUAGE_PRACTICE_ACCEPTED_MIME_TYPES,
  LANGUAGE_PRACTICE_MAX_FILE_SIZE_BYTES,
  LanguagePracticeTurnService,
  PracticeTurnUnavailableError,
} from './language-practice-turn.service';
import { LANGUAGE_PRACTICE_TURN_SERVICE } from './language-practice-turn.providers';
import { PracticeTurnProgressResponse, type PracticeTranscriptEvent, type PracticeTurnErrorCode } from './language-practice-turn-progress';

const TurnAudioInterceptor = FileInterceptor('audio', {
  storage: memoryStorage(),
  limits: { fileSize: LANGUAGE_PRACTICE_MAX_FILE_SIZE_BYTES, files: 1, fields: 1, parts: 3, fieldNameSize: 32, fieldSize: 64 },
});
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type VerifiedRequest = { verifiedIdentity?: { ownerId: string } };
type UploadedAudio = { buffer: Buffer; mimetype: string };
type SessionStore = Pick<LanguagePracticeSessionStore, 'getSession'>;
type TurnStore = Pick<LanguagePracticeTurnStore, 'listCompletedTurns'>;

@Controller('language-practice')
@UseGuards(ConfiguredVerifiedRequestGuard, RoleGuard)
@Roles('student')
export class LanguagePracticeTurnController {
  constructor(
    @Inject(LANGUAGE_PRACTICE_SESSION_STORE) private readonly sessions: SessionStore,
    @Inject(LANGUAGE_PRACTICE_TURN_STORE) private readonly turns: TurnStore,
    @Optional() @Inject(LANGUAGE_PRACTICE_TURN_SERVICE) private readonly turnService?: LanguagePracticeTurnService,
  ) {}

  @Post('sessions/:sessionId/turns')
  @UseInterceptors(TurnAudioInterceptor)
  async createTurn(
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, unknown>,
    @UploadedFile() file: UploadedAudio | undefined,
    @Req() request: VerifiedRequest,
  ) {
    try {
      return await this.processUploadedTurn(sessionId, body, file, request);
    } catch (error) {
      throw turnHttpException(error);
    }
  }

  @Post('sessions/:sessionId/turns/stream')
  @UseInterceptors(TurnAudioInterceptor)
  async streamTurn(
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, unknown>,
    @UploadedFile() file: UploadedAudio | undefined,
    @Req() request: VerifiedRequest,
    @Res() response: ServerResponse,
  ): Promise<void> {
    const progress = new PracticeTurnProgressResponse(response);
    try {
      const result = await this.processUploadedTurn(sessionId, body, file, request, event => progress.send(event));
      progress.send({ type: 'result', result });
    } catch (error) {
      if (progress.closed) return;
      const exception = turnHttpException(error);
      if (!progress.started) throw exception;
      const code = turnErrorCode(error);
      progress.send({ type: 'error', status: exception.getStatus(), ...(code ? { code } : {}) });
    }
  }

  private async processUploadedTurn(
    sessionId: string,
    body: Record<string, unknown>,
    file: UploadedAudio | undefined,
    request: VerifiedRequest,
    onTranscript?: (event: PracticeTranscriptEvent) => void,
  ) {
    try {
      const ownerId = this.ownerId(request);
      if (!UUID_PATTERN.test(sessionId) || !body || Object.keys(body).length !== 1 ||
          typeof body.clientTurnId !== 'string' || !UUID_PATTERN.test(body.clientTurnId)) {
        throw new BadRequestException('Invalid practice turn request.');
      }
      if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0 ||
          file.buffer.length > LANGUAGE_PRACTICE_MAX_FILE_SIZE_BYTES ||
          !(LANGUAGE_PRACTICE_ACCEPTED_MIME_TYPES as readonly string[]).includes(file.mimetype)) {
        throw new BadRequestException('Invalid practice audio.');
      }
      if (!this.turnService) {
        throw new HttpException('Conversation processing is not configured. Enable and configure the conversation coach, STT and TTS.', 503);
      }
      const result = await this.turnService.processTurn(ownerId, sessionId, body.clientTurnId, {
        buffer: file.buffer,
        mimeType: file.mimetype,
      }, onTranscript);
      let session;
      try {
        session = await this.getFreshSession(ownerId, sessionId);
      } catch {
        this.turnService.reportResponseSessionFailure();
        throw new Error();
      }
      const audioBase64 = result.audioWav ? result.audioWav.toString('base64') : null;
      return {
        id: result.turn.id,
        clientTurnId: result.turn.clientTurnId,
        sequence: result.turn.sequence,
        status: result.turn.status,
        transcript: result.turn.transcript,
        assistantResponse: result.turn.assistantResponse,
        completedAt: result.turn.completedAt,
        audioBase64,
        audioMimeType: audioBase64 === null ? null : 'audio/wav',
        session,
      };
    } finally {
      if (Buffer.isBuffer(file?.buffer)) file.buffer.fill(0);
    }
  }

  private ownerId(request: VerifiedRequest): string {
    if (typeof request.verifiedIdentity?.ownerId !== 'string') {
      throw new HttpException('Authentication service unavailable.', 503);
    }
    return request.verifiedIdentity.ownerId;
  }

  private async getFreshSession(ownerId: string, sessionId: string) {
    const session = await this.sessions.getSession(ownerId, sessionId);
    if (!session) throw new Error('Session detail unavailable.');
    const turns = await this.turns.listCompletedTurns(ownerId, sessionId);
    return { ...omitOpeningQuestion(session), turns };
  }
}

function turnErrorCode(error: unknown): PracticeTurnErrorCode | undefined {
  return error instanceof PracticeTurnUnavailableError && error.repeatResponse ? 'repeat_response' : undefined;
}

function turnHttpException(error: unknown): HttpException {
  if (error instanceof LanguagePracticeTurnAdmissionError) {
    if (error.reason === 'not_found') return new HttpException('Not found.', 404);
    return new HttpException('Language practice turn is unavailable.', 409);
  }
  if (error instanceof HttpException) return error;
  const message = 'Language practice turn is unavailable.';
  const code = turnErrorCode(error);
  return new HttpException(code ? { statusCode: 503, message, code } : message, 503);
}
