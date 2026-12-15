import type { AuthSession } from '../../auth-session';
import { isEmail, isName } from '../auth/profile';
import { boundedText, hasExactKeys, isRecord, isTimestamp, isUuid, LANGUAGE_PRACTICE_LEVELS, LANGUAGE_PRACTICE_TOPICS, LanguagePracticeClientError, parseReport, parseReportLearningSupport, responseError, type LanguagePracticeReport, type ReportLearningSupport, type SessionDetail } from '../language-practice/language-practice-client';
export type TeacherReportDetails = {
  report: LanguagePracticeReport;
  session: Pick<SessionDetail, 'topic' | 'level' | 'turns'>;
  learningSupport: ReportLearningSupport | null;
};
function isTopic(value: unknown): value is SessionDetail['topic'] {
  return LANGUAGE_PRACTICE_TOPICS.some(topic => topic === value);
}
function isLevel(value: unknown): value is SessionDetail['level'] {
  return LANGUAGE_PRACTICE_LEVELS.some(level => level === value);
}
function parseReportDetails(value: unknown, sessionId: string): TeacherReportDetails {
  if (!isRecord(value) || !hasExactKeys(value, ['report', 'session', 'learningSupport']) ||
      !isRecord(value.session) || !hasExactKeys(value.session, ['topic', 'level', 'turns']) ||
      !isTopic(value.session.topic) || !isLevel(value.session.level) || !Array.isArray(value.session.turns) ||
      value.session.turns.length > 256) throw new LanguagePracticeClientError('invalid-response');
  let previous = 0;
  const turns = value.session.turns.map(turn => {
    if (!isRecord(turn) || !hasExactKeys(turn, ['sequence', 'transcript', 'assistantResponse', 'completedAt']) ||
        typeof turn.sequence !== 'number' || !Number.isSafeInteger(turn.sequence) || turn.sequence <= previous ||
        !boundedText(turn.transcript, 30000, true) || !boundedText(turn.assistantResponse, 2000, true) ||
        !isTimestamp(turn.completedAt)) throw new LanguagePracticeClientError('invalid-response');
    previous = turn.sequence;
    return { sequence: turn.sequence, transcript: turn.transcript, assistantResponse: turn.assistantResponse, completedAt: turn.completedAt };
  });
  return { report: parseReport(value.report, sessionId), session: { topic: value.session.topic, level: value.session.level, turns },
    learningSupport: value.learningSupport === null ? null : parseReportLearningSupport(value.learningSupport) };
}
export type PracticeSubmission = {
  sessionId: string; studentId: string; studentName: string; studentEmail: string;
  status: 'ACTIVE' | 'EXPIRED' | 'COMPLETED'; startedAt: string; completedAt: string | null; reportAvailable: boolean;
};
function parseSubmission(value: unknown): PracticeSubmission {
  if (!isRecord(value) || !hasExactKeys(value, ['sessionId', 'studentId', 'studentName', 'studentEmail', 'status', 'startedAt', 'completedAt', 'reportAvailable']) ||
      !isUuid(value.sessionId) || !isUuid(value.studentId) || !isName(value.studentName) || !isEmail(value.studentEmail) ||
      typeof value.status !== 'string' || !['ACTIVE', 'EXPIRED', 'COMPLETED'].includes(value.status) ||
      !isTimestamp(value.startedAt) || !(value.completedAt === null || isTimestamp(value.completedAt)) || typeof value.reportAvailable !== 'boolean') {
    throw new LanguagePracticeClientError('invalid-response');
  }
  return value as PracticeSubmission;
}
export class TeacherResultsClient {
  constructor(private readonly session: AuthSession) {}
  async listSubmissions(practiceId: string): Promise<PracticeSubmission[]> {
    this.validateId(practiceId);
    const value = await this.get(`/api/language-practice/practices/${practiceId}/submissions`);
    if (!isRecord(value) || !hasExactKeys(value, ['submissions']) || !Array.isArray(value.submissions)) throw new LanguagePracticeClientError('invalid-response');
    const submissions = value.submissions.map(parseSubmission);
    if (new Set(submissions.map(item => item.sessionId)).size !== submissions.length) throw new LanguagePracticeClientError('invalid-response');
    return submissions;
  }
  async getReport(practiceId: string, sessionId: string): Promise<LanguagePracticeReport> {
    this.validateId(practiceId); this.validateId(sessionId);
    // Read the persisted student DTO; never invoke the student report-generation POST.
    return parseReport(await this.get(`/api/language-practice/practices/${practiceId}/submissions/${sessionId}/report`), sessionId);
  }
  async getReportDetails(practiceId: string, sessionId: string): Promise<TeacherReportDetails> {
    this.validateId(practiceId); this.validateId(sessionId);
    return parseReportDetails(await this.get(`/api/language-practice/practices/${practiceId}/submissions/${sessionId}/report/details`), sessionId);
  }
  private validateId(id: string) { if (!isUuid(id)) throw new LanguagePracticeClientError('invalid-input'); }
  private async get(path: string): Promise<unknown> {
    const response = await this.session.getWithRefresh(path);
    if (!response) throw new LanguagePracticeClientError('unavailable');
    if (!response.ok) throw responseError(response.status);
    try { return await response.json(); } catch { throw new LanguagePracticeClientError('invalid-response'); }
  }
}
