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
    {learningSupport && (report.corrections.length > 0 || report.strengths.length > 0 || report.recommendations.length > 0) &&
      <details className="mt-6 rounded-xl border bg-card p-5 [overflow-wrap:anywhere]">
        <summary className="cursor-pointer text-lg font-semibold">Original saved notes</summary>
        {report.corrections.length > 0 && <section className="mt-4">
          <h2 className="font-semibold">Original corrections</h2>
          <ul className="mt-2 space-y-2">{report.corrections.map(note => <li key={note.sequence} className="whitespace-pre-wrap">
            <a className="font-medium underline" href={`#turn-${note.sequence}`}>Turn {note.sequence}</a>: {note.correctedPhrase}
            <p>{note.explanation}</p>
          </li>)}</ul>
        </section>}
        {[{ title: 'Original observed strengths', items: report.strengths }, { title: 'Original recommendations', items: report.recommendations }].map(({ title, items }) => items.length > 0 &&
          <section key={title} className="mt-4"><h2 className="font-semibold">{title}</h2>
            <ul className="mt-2 list-disc pl-5">{items.map((item, index) => <li key={index} className="whitespace-pre-wrap">{item}</li>)}</ul>
          </section>)}
      </details>}
  </div>;
}
