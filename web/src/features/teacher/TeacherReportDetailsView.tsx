import { PracticeReportContent } from '../language-practice/PracticeReportContent';
import type { TeacherReportDetails } from './teacher-results-client';

export function TeacherReportDetailsView({ details, practiceTitle }: { details: TeacherReportDetails; practiceTitle: string }) {
  const { report, session, learningSupport } = details;
  return <div data-practice-report-print>
    <h1 className="hidden text-2xl font-semibold print:block">Saved student report · {practiceTitle}</h1>
    <p className="mb-4 text-sm text-muted-foreground">Read-only persisted report · Saved <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString()}</time></p>
    <button type="button" className="practice-report-export" aria-describedby="report-export-hint" onClick={() => window.print()}>Export to PDF</button>
    <p id="report-export-hint" className="mb-4 mt-1 text-xs text-muted-foreground">Choose Save as PDF in the print dialog. Audio playback is not included.</p>
    <PracticeReportContent report={report} session={session} learningSupport={learningSupport} />
  </div>;
}
