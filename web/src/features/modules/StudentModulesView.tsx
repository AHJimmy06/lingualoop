import { useEffect, useRef, useState } from 'react';
import { activityLabels, ModuleActivityView, ModuleActivityVisual, type LearnerModuleActivity, type LearnerModuleAnswer, type LearnerModuleAttemptResult, type LearnerModuleHint } from './ModuleActivityView';
import './student-modules.css';

export type { LearnerActivityProgress, LearnerModuleActivity, LearnerModuleActivityType, LearnerModuleAnswer, LearnerModuleAttemptResult, LearnerModuleVisual } from './ModuleActivityView';

interface CompletionCounts { completed: number; total: number }
interface SectionCompletion extends CompletionCounts { id: string; title: string }
export interface LearnerModuleSummary { id: string; title: string; completion?: CompletionCounts & { sections?: SectionCompletion[] } }
export type ObjectivePractice = { mode: 'writing'; prompt: string; requirements: string[] } | { mode: 'speaking'; prompt: string; vocabulary: { word: string; definition: string }[]; practiceId?: string };
export interface LearnerModuleSection { id: string; title: string; activities: LearnerModuleActivity[]; practice?: ObjectivePractice }
export interface WritingFeedback { syntax: string; coherence: string; nextStep: string }
export interface LearnerModuleDetail extends LearnerModuleSummary { sections: LearnerModuleSection[] }
export interface StudentModulesViewProps {
  embedded?: boolean;
  initialUnitId?: string;
  onOpenUnit?: (unitId: string) => void;
  onBackToModules?: () => void;
  listModules: () => Promise<LearnerModuleSummary[]>;
  loadModule: (moduleId: string) => Promise<LearnerModuleDetail>;
  submitAttempt: (moduleId: string, activityId: string, answer: LearnerModuleAnswer) => Promise<LearnerModuleAttemptResult>;
  loadHint: (moduleId: string, activityId: string) => Promise<LearnerModuleHint>;
  synthesize: (text: string) => Promise<Blob[]>;
  writingFeedback: (moduleId: string, sectionId: string, text: string) => Promise<WritingFeedback>;
}

type Selection = {
  unitId: string;
  sectionId?: string;
  activityId?: string;
  showProgress?: boolean;
  revision: number;
};
type UnitResource = { id: string; detail?: LearnerModuleDetail; failed?: boolean };

function completionCount(activities: LearnerModuleActivity[]) {
  return activities.filter(activity => activity.progress?.completed).length;
}

function sectionProgressLabel(section: SectionCompletion) {
  const label = section.title === section.id || section.title.startsWith(`${section.id} `) ? section.title : `${section.id} ${section.title}`;
  return `${label}: ${section.total ? `${section.completed} of ${section.total} finished` : 'No activities'}`;
}

function completionWidth(value: CompletionCounts) {
  return `${value.total ? value.completed / value.total * 100 : 0}%`;
}

function Completion({ title, activities }: { title: string; activities: LearnerModuleActivity[] }) {
  const completed = completionCount(activities);
  return <section className="sm-completion" aria-label={title}>
    <div><h2 className="sm-eyebrow">{title}</h2><p><strong>{completed} of {activities.length} activities finished</strong></p>
      {activities.length > 0 && <>
        <progress className="sr-only" aria-label={title} value={completed} max={activities.length} />
        <div className="sm-progress-track" aria-hidden="true"><div className="sm-progress-fill" style={{ width: `${completed / activities.length * 100}%` }} /></div>
      </>}</div>
    <p>Completion isn’t a score. Scores stay with each activity.</p>
  </section>;
}

function activityState(activity: LearnerModuleActivity) {
  const progress = activity.progress;
  if (!progress?.attempts) return 'Not started';
  if (progress.bestScore === null) return progress.completed && activity.type === 'reveal-card' ? 'Viewed' : 'Ungraded';
  return progress.completed ? 'Completed' : 'In progress';
}

function ActivityRecord({ activity }: { activity: LearnerModuleActivity }) {
  const progress = activity.progress;
  const state = activityState(activity);
  return <li className="sm-record">
    {activity.visual && <ModuleActivityVisual visual={activity.visual} />}
    <div className="sm-record-body">
      <p className="sm-eyebrow">{activityLabels[activity.type]}</p>
      <h3>{activity.prompt}</h3>
      <p className="sm-badge">{state}</p>
      {!progress?.attempts ? <p>No attempts yet</p> : <>
        <p>{progress.attempts} {progress.attempts === 1 ? 'attempt' : 'attempts'}</p>
        {progress.bestScore === null ? <p>Not graded</p> : <dl className="sm-metrics">
          <div><dt>First score</dt><dd>{progress.firstScore ?? 'Not graded'}</dd></div>
          <div><dt>Best score</dt><dd>{progress.bestScore}</dd></div>
        </dl>}
      </>}
    </div>
  </li>;
}

export function StudentModulesView({ embedded, initialUnitId, onOpenUnit, onBackToModules, listModules, loadModule, submitAttempt, loadHint, synthesize, writingFeedback }: StudentModulesViewProps) {
  const [catalogue, setCatalogue] = useState<LearnerModuleSummary[]>();
  const [catalogueError, setCatalogueError] = useState(false);
  const [catalogueRevision, setCatalogueRevision] = useState(0);
  const [selection, setSelection] = useState<Selection | undefined>(() => initialUnitId ? { unitId: initialUnitId, revision: 0 } : undefined);
  const [unitResource, setUnitResource] = useState<UnitResource>();
  const [writingText, setWritingText] = useState('');
  const [writingState, setWritingState] = useState<{ sectionId: string; pending: boolean; error?: string; feedback?: WritingFeedback }>();
  const writingRequest = useRef(0);
  const unitId = selection?.unitId;
  const revision = selection?.revision;

  useEffect(() => {
    if (initialUnitId && onBackToModules) return;
    let active = true;
    setCatalogueError(false);
    async function load() {
      try {
        const modules = await listModules();
        if (active) setCatalogue(modules);
      } catch { if (active) setCatalogueError(true); }
    }
    void load();
    return () => { active = false; };
  }, [catalogueRevision, initialUnitId, listModules, onBackToModules]);

  useEffect(() => {
    if (!unitId) return;
    let active = true;
    setUnitResource(previous => ({ id: unitId, detail: previous?.id === unitId ? previous.detail : undefined }));
    async function load(id: string) {
      try {
        const detail = await loadModule(id);
        if (active) setUnitResource({ id, detail });
      } catch {
        if (active) setUnitResource(previous => ({ id, detail: previous?.id === id ? previous.detail : undefined, failed: true }));
      }
    }
    void load(unitId);
    return () => { active = false; };
  }, [unitId, revision, loadModule]);

  function refreshUnit(id: string) {
    setSelection(previous => previous?.unitId === id ? { ...previous, revision: previous.revision + 1 } : previous);
  }

  const resource = unitResource?.id === unitId ? unitResource : undefined;
  const unit = resource?.detail;
  const section = unit?.sections.find(section => section.id === selection?.sectionId);
  const activeActivity = section?.activities.find(item => item.id === selection?.activityId) ?? section?.activities[0];
  const activeIndex = activeActivity && section ? section.activities.indexOf(activeActivity) : -1;
  const overviewActivities = section?.activities ?? unit?.sections.flatMap(item => item.activities) ?? [];

  useEffect(() => {
    writingRequest.current += 1;
    setWritingText('');
    setWritingState(undefined);
  }, [unitId, section?.id]);

  async function submitWriting() {
    if (!unit || !section || section.practice?.mode !== 'writing' || !writingText.trim()) return;
    const request = ++writingRequest.current;
    setWritingState({ sectionId: section.id, pending: true });
    try {
      const feedback = await writingFeedback(unit.id, section.id, writingText);
      if (writingRequest.current === request) setWritingState({ sectionId: section.id, pending: false, feedback });
    } catch {
      if (writingRequest.current === request) setWritingState({ sectionId: section.id, pending: false, error: 'Feedback is unavailable right now. Please try again.' });
    }
  }

  return <section className={embedded ? 'sm-root sm-embedded' : 'sm-root sm-wide'} lang="en" aria-label="Student modules">
    {selection && <nav className="sm-actions sm-back" aria-label="Module navigation">
      <button type="button" onClick={() => {
        if (onBackToModules) onBackToModules();
        else { setSelection(undefined); setUnitResource(undefined); }
      }}>Back to modules</button>
      {section && <button type="button" onClick={() => setSelection({ unitId: selection.unitId, revision: selection.revision })}>Back to unit</button>}
    </nav>}
    {embedded ? <header className="sm-embedded-header">
      <h3>Modules</h3><p>Explore published units and track your progress.</p>
    </header> : <header key={`${unitId ?? 'catalogue'}:${section?.id ?? 'overview'}`} className="sm-hero sm-arrival">
      <p className="sm-eyebrow">{section ? `Module · ${unit?.title}` : 'Learning modules'}</p>
      <h1>{section?.title ?? unit?.title ?? (selection ? 'Unit overview' : 'Modules')}</h1>
      <p>{section ? 'Practice and review progress for this section.' : selection ? 'Choose a section to practice and review your progress.' : 'Explore published units and practice English at your own pace.'}</p>
    </header>}
    {!selection ? <>
      {catalogueError ? <div className="sm-panel"><p role="alert">Could not load modules.</p>
        <button type="button" onClick={() => setCatalogueRevision(current => current + 1)}>Retry loading modules</button></div>
        : !catalogue ? <p role="status">Loading modules…</p>
        : catalogue.length === 0 ? <p className="sm-panel">No modules are available yet.</p>
        : <ul className="sm-grid sm-arrival" aria-label="Published modules">{catalogue.map(item => <li key={item.id}>
          <button className="sm-card" type="button" aria-label={item.title} aria-describedby={item.completion ? `module-completion-${item.id}` : undefined}
            onClick={() => {
              if (onOpenUnit) onOpenUnit(item.id);
              else setSelection({ unitId: item.id, revision: 0 });
            }}>
            <span className="sm-eyebrow">Module</span><strong>{item.title}</strong>
            {item.completion && <span className="sm-card-progress">
              <span id={`module-completion-${item.id}`}>{item.completion.completed} of {item.completion.total} activities finished
                {item.completion.sections?.length ? <span className="sr-only">. {item.completion.sections.map(sectionProgressLabel).join('; ')}.</span> : null}
              </span>
              {item.completion.sections?.length ? <span className="sm-progress-segments" aria-hidden="true">
                {item.completion.sections.map(section => <span className="sm-progress-track sm-progress-segment" key={section.id} title={sectionProgressLabel(section)}>
                  <span className="sm-progress-fill" style={{ width: completionWidth(section) }} />
                </span>)}
              </span> : <span className="sm-progress-track" aria-hidden="true"><span className="sm-progress-fill"
                style={{ width: completionWidth(item.completion) }} /></span>}
            </span>}
            <span className="sm-card-footer">Open unit <span aria-hidden="true">→</span></span>
          </button>
        </li>)}</ul>}
    </> : <>
      {resource?.failed && <div className="sm-panel"><p role="alert">{unit ? 'Could not refresh progress.' : 'Could not load the unit.'}</p>
        <button type="button" onClick={() => refreshUnit(selection.unitId)}>{unit ? 'Refresh progress' : 'Retry loading unit'}</button></div>}
      {!unit && !resource?.failed && <p role="status">Loading unit…</p>}
      {unit && <>
        <Completion title={section ? 'Section completion' : 'Unit completion'} activities={overviewActivities} />
        {!section ? <section className="sm-answer-stack sm-arrival" aria-label="Unit sections">
          <h2>Unit sections</h2>
          {unit.sections.length === 0 ? <p className="sm-panel">This unit has no sections yet.</p> : <ul className="sm-grid sm-unit-sections">
            {unit.sections.map(item => <li key={item.id}>
              <button className="sm-card" type="button" aria-label={item.title}
                onClick={() => setSelection({ ...selection, sectionId: item.id, activityId: undefined, showProgress: false })}>
                <span className="sm-eyebrow">Section</span><strong>{item.title}</strong>
                <span className="sm-card-footer">{completionCount(item.activities)} of {item.activities.length} finished <span aria-hidden="true">→</span></span>
              </button>
            </li>)}
          </ul>}
        </section> : <>
          <div role="group" className="sm-actions" aria-label="Section view">
            <button type="button" aria-pressed={!selection.showProgress} onClick={() => setSelection({ ...selection, showProgress: false })}>Practice</button>
            <button type="button" aria-pressed={!!selection.showProgress} onClick={() => setSelection({ ...selection, showProgress: true })}>My progress</button>
          </div>
          {!selection.showProgress && section.practice?.mode === 'writing' && <section className="sm-panel sm-answer-stack" aria-labelledby="objective-writing-title">
            <p className="sm-eyebrow">Writing practice</p><h2 id="objective-writing-title">{section.practice.prompt}</h2>
            <h3>Requirements</h3><ul>{section.practice.requirements.map(item => <li key={item}>{item}</li>)}</ul>
            <label htmlFor="objective-writing-response">Your writing</label>
            <textarea id="objective-writing-response" value={writingText} onChange={event => setWritingText(event.currentTarget.value)} rows={8} />
            <button type="button" disabled={!writingText.trim() || writingState?.pending} onClick={submitWriting}>{writingState?.pending ? 'Reviewing writing…' : 'Get feedback'}</button>
            {writingState?.error && <p role="alert">{writingState.error}</p>}
            {writingState?.feedback && <section aria-label="Writing feedback"><h3>Feedback</h3><p><strong>Syntax</strong> {writingState.feedback.syntax}</p><p><strong>Coherence</strong> {writingState.feedback.coherence}</p><p><strong>Next step</strong> {writingState.feedback.nextStep}</p></section>}
          </section>}
          {!selection.showProgress && section.practice?.mode === 'speaking' && <section className="sm-panel sm-answer-stack" aria-label="Speaking practice"><p className="sm-eyebrow">Speaking practice</p><h2>{section.practice.prompt}</h2><h3>Vocabulary</h3><dl>{section.practice.vocabulary.map(item => <div key={item.word}><dt><strong>{item.word}</strong></dt><dd>{item.definition}</dd></div>)}</dl>{section.practice.practiceId && <a href={`/language-practice/practices/${encodeURIComponent(section.practice.practiceId)}`}>Open speaking coach</a>}</section>}
          {!activeActivity ? <p className="sm-panel">This section has no activities yet.</p>
            : selection.showProgress ? <section className="sm-answer-stack sm-arrival" aria-label="Section progress">
              <h2>Activity records</h2>
              <ul className="sm-grid">
                {section.activities.map(activity => <ActivityRecord key={activity.id} activity={activity} />)}
              </ul>
            </section> : <div className="sm-workspace">
              <nav className="sm-rail" aria-label="Activities in this section">
                <h2>Activities</h2>
                <ol>{section.activities.map((activity, index) => <li key={activity.id}>
                  <button type="button" aria-current={activeActivity.id === activity.id ? 'step' : undefined}
                    onClick={() => setSelection({ ...selection, activityId: activity.id })}>
                    <span className="sm-step">{index + 1}</span><span>{activityLabels[activity.type]}<small>{activityState(activity)}</small></span>
                  </button>
                </li>)}</ol>
              </nav>
              <div key={activeActivity.id} className="sm-answer-stack sm-arrival">
                <ModuleActivityView activity={activeActivity}
                  onHint={() => loadHint(unit.id, activeActivity.id)} onListen={synthesize}
                  onAttempt={async answer => {
                    const result = await submitAttempt(unit.id, activeActivity.id, answer);
                    refreshUnit(unit.id);
                    setCatalogueRevision(current => current + 1);
                    return result;
                  }} />
                {activeIndex < section.activities.length - 1 && <div className="sm-actions">
                  <button className="sm-next" type="button" onClick={() => setSelection({ ...selection, activityId: section.activities[activeIndex + 1].id })}>Next activity</button>
                </div>}
              </div>
            </div>}
        </>}
      </>}
    </>}
  </section>;
}
