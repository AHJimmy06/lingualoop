import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import type { LearnerModuleActivity } from './ModuleActivityView';
import { DraftActivityEditor, type DraftActivityUpdate } from './DraftActivityEditor';
import { ActivityHelp } from './ActivityHelp';
import './teacher-module-builder.css';

const activityLabels = {
  'match-pictures-words': 'Match pictures and words',
  'build-sentence': 'Build the sentence',
  'fill-blank': 'Fill in the blank',
  'read-choose': 'Read and choose',
  'listen-decide': 'Listen and decide',
  'look-write': 'Look and write',
};

export type ActivityType = keyof typeof activityLabels;
export type ActivityCounts = Partial<Record<ActivityType, number>>;
export type ObjectivePractice = { mode: 'writing'; prompt: string; requirements: string[] } | { mode: 'speaking'; prompt: string; vocabulary: { word: string; definition: string }[]; practiceId?: string };
export interface ModuleSection { id: string; title: string; objective?: { text: string; mode: 'speaking' | 'writing' | 'general' }; practice?: ObjectivePractice }
export interface ModuleInspection { title: string; sections: (ModuleSection & { text?: string })[] }
export interface ModuleSectionPlan { sectionId: string; counts: ActivityCounts; sourceText?: string; objectiveEnabled?: boolean }
export interface GeneratedModuleDraft {
  id: string;
  title: string;
  sections: (ModuleSection & { counts: ActivityCounts; activities?: LearnerModuleActivity[] })[];
}
export interface TeacherModuleSummary { id: string; title: string; state: 'draft' | 'published' }
export interface TeacherModuleBuilderProps {
  inspect: (docx: File) => Promise<ModuleInspection>;
  generate: (docx: File, plan: ModuleSectionPlan[], settings?: { difficulty: 'easy' | 'medium' | 'hard'; englishLevel: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' }) => Promise<GeneratedModuleDraft>;
  publish: (draftId: string) => Promise<void>;
  saveActivity: (draftId: string, update: DraftActivityUpdate) => Promise<GeneratedModuleDraft>;
  listModules?: () => Promise<TeacherModuleSummary[]>;
  openDraft?: (moduleId: string) => Promise<GeneratedModuleDraft>;
  createRevision?: (moduleId: string) => Promise<GeneratedModuleDraft>;
  removeActivity?: (draftId: string, activityId: string) => Promise<GeneratedModuleDraft>;
  appendActivities?: (draftId: string, docx: File, plan: ModuleSectionPlan[], settings: { difficulty: 'easy' | 'medium' | 'hard'; englishLevel: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' }) => Promise<GeneratedModuleDraft>;
}

const activityTypes = (Object.keys(activityLabels).filter(type => type !== 'look-write')) as ActivityType[];
const steps = [{ id: 1, label: 'Source' }, { id: 2, label: 'Review & plan' }, { id: 3, label: 'Edit draft' }] as const;
const panel = 'min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5';
const eyebrow = 'text-xs font-semibold tracking-widest uppercase text-primary';
const hint = 'text-sm text-muted-foreground';
const heading = 'text-xl font-semibold tracking-tight';
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const button = `min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-60 ${focus}`;
const primary = `${button} border-primary bg-primary text-primary-foreground enabled:hover:bg-primary/85`;
const secondary = `${button} border-border bg-card enabled:hover:bg-muted`;
const sectionName = ({ id, title }: ModuleSection) => title === id || title.startsWith(`${id} `) ? title : `${id} ${title}`;

function total(counts: ActivityCounts) {
  return activityTypes.reduce((sum, type) => sum + BigInt(counts[type] ?? 0), 0n);
}

export function TeacherModuleBuilder({ inspect, generate, publish, saveActivity, listModules, openDraft, createRevision, removeActivity, appendActivities }: TeacherModuleBuilderProps) {
  const prefix = useId();
  const picker = useRef<HTMLInputElement>(null);
  const sourceFile = useRef<File | null>(null);
  type Operation = { kind: 'inspect' | 'generate' | 'save' | 'publish' | 'open' | 'remove' };
  const currentOperation = useRef<Operation | null>(null);
  const [pending, setPending] = useState<Operation['kind'] | null>(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<ModuleInspection | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewedText, setReviewedText] = useState(new Map<string, string>());
  const [entries, setEntries] = useState(new Map<string, Partial<Record<ActivityType, string>>>());
  const [invalidType, setInvalidType] = useState<ActivityType | null>(null);
  const [review, setReview] = useState<{ draft: GeneratedModuleDraft; published: boolean } | null>(null);
  const [error, setError] = useState('');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [englishLevel, setEnglishLevel] = useState<'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2'>('B1');
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [activeActivityId, setActiveActivityId] = useState<string | null>(null);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [workingText, setWorkingText] = useState('');
  const [workingCounts, setWorkingCounts] = useState<Record<string, string>>({});
  const [enabledObjectives, setEnabledObjectives] = useState(new Set<string>());
  const [workingObjectiveEnabled, setWorkingObjectiveEnabled] = useState(false);
  const sectionTrigger = useRef<HTMLButtonElement>(null);
  const sectionDialog = useRef<HTMLDialogElement>(null);
  const [dirtyActivityIds, setDirtyActivityIds] = useState(new Set<string>());
  const [modules, setModules] = useState<TeacherModuleSummary[]>([]);
  const [modulesError, setModulesError] = useState('');
  const [appendTargetId, setAppendTargetId] = useState<string | null>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);

  useEffect(() => () => { currentOperation.current = null; }, []);
  useEffect(() => {
    if (previousStep.current !== step) stepHeading.current?.focus();
    previousStep.current = step;
  }, [step]);

  const sections = preview?.sections ?? [];
  const selected = sections.find(section => section.id === selectedId);
  const editingSection = sections.find(section => section.id === editingSectionId);
  const targets = new Map(review?.draft.sections.map(section => [section.id, section]));
  const objectiveEligibleIds = new Set(sections.filter(section =>
    (section.objective?.mode === 'writing' || section.objective?.mode === 'speaking') &&
    (!appendTargetId || (targets.has(section.id) && !targets.get(section.id)?.practice))).map(section => section.id));
  const objectiveIds = new Set([...enabledObjectives].filter(id => objectiveEligibleIds.has(id)));
  const editingObjectiveMode = editingSection?.objective?.mode;
  const plan = sections.map(({ id }) => {
    const counts: ActivityCounts = {};
    for (const type of activityTypes) {
      const count = Number(entries.get(id)?.[type] ?? 0);
      if (count > 0) counts[type] = count;
    }
    const sourceText = reviewedText.get(id);
    const objectiveEnabled = objectiveIds.has(id);
    return { sectionId: id, counts, ...(objectiveEnabled ? { objectiveEnabled } : {}),
      ...((Object.keys(counts).length || objectiveEnabled) && sourceText !== undefined ? { sourceText } : {}) };
  });
  const appendPlan = appendTargetId
    ? plan.filter(entry => targets.has(entry.sectionId) && (total(entry.counts) > 0n || objectiveIds.has(entry.sectionId)))
    : plan;
  const sectionTotals = new Map(appendPlan.map(({ sectionId, counts }) => [sectionId, total(counts)]));
  const planned = [...sectionTotals.values()].reduce((sum, count) => sum + count, 0n);
  const exceedsLimits = planned > 48n || [...sectionTotals.values()].some(count => count > 12n) ||
    appendPlan.some(({ counts }) => activityTypes.some(type => (counts[type] ?? 0) > 5));
  const invalidReviewedText = appendPlan.some(entry => entry.sourceText !== undefined && (!entry.sourceText.trim() || entry.sourceText.length > 12_000));
  const objectiveCount = objectiveIds.size;
  const plannedTotal = planned + BigInt(objectiveCount);
  const canGenerate = pending === null && appendPlan.length > 0 && plannedTotal > 0n && !exceedsLimits && !invalidReviewedText;
  const draftSection = review?.draft.sections.find(section => section.id === activeSectionId) ?? review?.draft.sections[0];
  const draftActivities = draftSection?.activities?.filter(activity => activity.type !== 'reveal-card' && activity.type !== 'look-write') ?? [];
  const draftActivity = draftActivities.find(activity => activity.id === activeActivityId) ?? draftActivities[0];
  const isDirty = dirtyActivityIds.size > 0;
  const objectiveLabel = editingObjectiveMode === 'speaking' ? 'Conversation' : editingObjectiveMode === 'writing' ? 'Writing' : null;
  const objectiveRow = editingSection && objectiveLabel && <tr className="border-b border-border">
    <th scope="row" className="py-2 pr-2 font-medium">{objectiveLabel}</th>
    <td className="py-1 text-right">
      {objectiveEligibleIds.has(editingSection.id)
        ? <button type="button" role="switch" aria-label={objectiveLabel} aria-checked={workingObjectiveEnabled}
          disabled={pending !== null} className={`inline-flex min-h-11 items-center justify-end gap-1.5 text-xs font-medium ${focus}`}
          onClick={() => setWorkingObjectiveEnabled(enabled => !enabled)}>
          <span aria-hidden="true" className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full border px-0.5 ${workingObjectiveEnabled ? 'justify-end border-primary bg-primary' : 'justify-start border-border bg-muted'}`}>
            <span className={`h-3.5 w-3.5 rounded-full ${workingObjectiveEnabled ? 'bg-primary-foreground' : 'bg-muted-foreground'}`} />
          </span>
          {workingObjectiveEnabled ? 'Active' : 'Inactive'}
        </button>
        : <span className={hint}>{targets.get(editingSection.id)?.practice ? 'Already added' : 'Unavailable'}</span>}
    </td>
  </tr>;

  useEffect(() => {
    const dialog = sectionDialog.current;
    if (editingSection && dialog && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>('textarea')?.focus();
    }
    if (!editingSection && dialog?.open) {
      dialog.close();
      sectionTrigger.current?.focus();
    }
  }, [editingSection]);

  function openSection(section: ModuleSection & { text?: string }) {
    setSelectedId(section.id);
    setWorkingText(reviewedText.get(section.id) ?? section.text ?? '');
    const counts: Record<string, string> = {};
    for (const type of activityTypes) counts[type] = entries.get(section.id)?.[type] ?? '0';
    setWorkingCounts(counts);
    setWorkingObjectiveEnabled(objectiveIds.has(section.id));
    setInvalidType(null);
    setEditingSectionId(section.id);
  }

  function closeSection(save: boolean) {
    if (save && editingSection) {
      if (Object.values(workingCounts).some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) {
        setInvalidType(activityTypes.find(type => !/^\d+$/.test(workingCounts[type] ?? '') || !Number.isSafeInteger(Number(workingCounts[type]))) ?? null);
        return;
      }
      setReviewedText(previous => {
        const next = new Map(previous);
        if (workingText === (editingSection.text ?? '')) next.delete(editingSection.id);
        else next.set(editingSection.id, workingText);
        return next;
      });
      setEntries(previous => new Map(previous).set(editingSection.id, workingCounts));
      setEnabledObjectives(previous => {
        const next = new Set(previous);
        if (workingObjectiveEnabled && objectiveEligibleIds.has(editingSection.id)) next.add(editingSection.id);
        else next.delete(editingSection.id);
        return next;
      });
    }
    setEditingSectionId(null);
    setInvalidType(null);
  }

  function start(kind: Operation['kind']) {
    const operation = { kind };
    currentOperation.current = operation;
    setPending(kind);
    setError('');
    return operation;
  }

  function finish(operation: Operation) {
    if (currentOperation.current !== operation) return;
    currentOperation.current = null;
    setPending(null);
  }

  function resetSource(preserveDraft = false) {
    currentOperation.current = null;
    sourceFile.current = null;
    setPending(null);
    setFileName('');
    setPreview(null);
    setSelectedId(null);
    setReviewedText(new Map());
    setEntries(new Map());
    setEnabledObjectives(new Set());
    setInvalidType(null);
    if (!preserveDraft) setReview(null);
    setStep(1);
    if (!preserveDraft) setActiveSectionId(null);
    setActiveActivityId(null);
    setDirtyActivityIds(new Set());
    setError('');
  }

  async function chooseSource(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Reset the picker so selecting the same file again can retry inspection.
    input.value = '';
    if (!file || currentOperation.current?.kind === 'publish') return;
    resetSource(appendTargetId !== null);
    if (!/\.docx$/i.test(file.name)) { setError('Choose a .docx file.'); return; }
    sourceFile.current = file;
    setFileName(file.name);
    const operation = start('inspect');
    try {
      const result = await inspect(file);
      if (currentOperation.current !== operation) return;
      setPreview(result);
      setSelectedId(result.sections[0]?.id ?? null);
    } catch {
      if (currentOperation.current === operation) setError('Could not inspect the DOCX. Choose a readable .docx file and try again.');
    } finally { finish(operation); }
  }

  function removeSource() {
    if (currentOperation.current?.kind === 'publish') return;
    resetSource(appendTargetId !== null);
    picker.current?.focus();
  }

  function changeCount(sectionId: string, type: ActivityType, value: string) {
    if (currentOperation.current) return;
    if (!/^\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      setInvalidType(type);
      return;
    }
    setInvalidType(null);
    setEntries(previous => new Map(previous).set(sectionId, { ...previous.get(sectionId), [type]: value }));
  }

  async function generateDraft() {
    const file = sourceFile.current;
    if (!file || !canGenerate || currentOperation.current || (appendTargetId && !appendActivities)) return;
    const operation = start('generate');
    try {
      const settings = { difficulty, englishLevel };
      const draft = appendTargetId && appendActivities
        ? await appendActivities(appendTargetId, file, appendPlan, settings)
        : await generate(file, plan, settings);
      if (currentOperation.current === operation) {
        setReview({ draft, published: false });
        setAppendTargetId(null);
        setActiveSectionId((draft.sections.find(section => section.activities?.some(activity => activity.type !== 'reveal-card')) ?? draft.sections[0])?.id ?? null);
        setActiveActivityId(null);
        setDirtyActivityIds(new Set());
        setStep(3);
      }
    } catch (error) {
      if (currentOperation.current === operation) {
        setError(error instanceof Error && 'status' in error && error.status === 502
          ? 'The generated activities did not match your plan. No draft was saved. Try requesting fewer activities for a section.'
          : 'Could not generate a draft. Check your plan and try again.');
      }
    } finally { finish(operation); }
  }

  function beginAppend() {
    if (!review || review.published || pending || isDirty || !appendActivities) return;
    setAppendTargetId(review.draft.id);
    resetSource(true);
    setStep(1);
  }

  function cancelAppend() {
    setAppendTargetId(null);
    setPreview(null); setFileName(''); sourceFile.current = null;
    setEntries(new Map()); setReviewedText(new Map()); setEnabledObjectives(new Set());
    setStep(3);
  }

  async function openExisting(moduleId: string, revise: boolean) {
    const action = revise ? createRevision : openDraft;
    if (!action || pending || isDirty || appendTargetId !== null) return;
    const operation = start('open');
    try {
      const draft = await action(moduleId);
      if (currentOperation.current === operation) {
        setReview({ draft, published: false });
        setActiveSectionId(draft.sections[0]?.id ?? null);
        setActiveActivityId(null);
        setStep(3);
      }
    } catch {
      if (currentOperation.current === operation) setError(revise ? 'Could not create a private revision. Try again.' : 'Could not open this draft. Try again.');
    } finally { finish(operation); }
  }

  async function deleteActivity(activityId: string) {
    if (!review || review.published || !removeActivity || pending || isDirty) return;
    if (!window.confirm('Remove this activity from the private draft? Published student content will not change.')) return;
    const operation = start('remove');
    try {
      const draft = await removeActivity(review.draft.id, activityId);
      if (currentOperation.current === operation) {
        setReview({ draft, published: false });
        const remaining = draft.sections.find(section => section.id === activeSectionId)?.activities ?? [];
        setActiveActivityId(remaining.find(activity => activity.id !== activityId)?.id ?? remaining[0]?.id ?? null);
      }
    } catch { if (currentOperation.current === operation) setError('Could not remove this activity. Try again.'); }
    finally { finish(operation); }
  }

  async function refreshModules() {
    if (!listModules || pending) return;
    setModulesError('');
    try { setModules(await listModules()); }
    catch { setModulesError('Could not load your modules. Try again.'); }
  }

  async function publishDraft() {
    if (!review || review.published || currentOperation.current || isDirty) return;
    const operation = start('publish');
    try {
      await publish(review.draft.id);
      if (currentOperation.current === operation) setReview({ ...review, published: true });
    } catch {
      if (currentOperation.current === operation) setError('Could not confirm publication. Try again.');
    } finally { finish(operation); }
  }

  async function saveActivityEdit(update: DraftActivityUpdate) {
    if (!review || review.published || currentOperation.current) throw new Error('Draft is not editable.');
    const operation = start('save');
    try {
      const draft = await saveActivity(review.draft.id, update);
      if (currentOperation.current === operation) {
        setReview({ draft, published: false });
        setDirtyActivityIds(previous => { const next = new Set(previous); next.delete(update.activityId); return next; });
      }
    } finally { finish(operation); }
  }

  function leaveEditor() {
    if (currentOperation.current) return false;
    if (isDirty) {
      setError('Save or discard your activity changes before leaving this editor.');
      return false;
    }
    setError('');
    return true;
  }

  function navigateStep(next: 1 | 2 | 3) {
    if (next === step || (next === 2 && !sections.length) || (next === 3 && !review) || !leaveEditor()) return;
    setStep(next);
  }

  const status = pending === 'inspect' ? 'Inspecting DOCX…' : pending === 'generate' ? 'Generating draft…' : pending === 'save' ? 'Saving draft changes…' : pending === 'publish'
    ? 'Publishing module…' : review?.published ? 'Module published and available to students.' : review ? 'Draft ready for review.' : '';

  return <div className="module-builder mx-auto w-full max-w-6xl space-y-4 [overflow-wrap:anywhere]">
    <header className="rounded-2xl bg-primary p-5 text-primary-foreground sm:p-8">
      <p className="text-xs font-semibold tracking-widest uppercase">Teacher workspace</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-5xl">Module Builder</h1>
      <p className="mt-2 max-w-md text-sm sm:text-base">Plan English practice one section at a time, then generate and review a module before sharing it.</p>
    </header>
    <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm">Content type: <strong>Module</strong></p>
    <nav className="builder-steps" aria-label="Module creation progress">
      {steps.map(({ id, label }) => <button key={id} type="button" className="builder-step" aria-current={step === id ? 'step' : undefined}
        disabled={pending !== null || (id === 2 && !sections.length) || (id === 3 && !review)} onClick={() => navigateStep(id)}>
        <span className="builder-step-number" aria-hidden="true">{id}</span><span>{label}</span>
      </button>)}
    </nav>
    <p className="sr-only" aria-live="polite">Step {step} of {steps.length}: {steps[step - 1].label}</p>
    <div key={step} className="builder-screen grid min-w-0 items-start gap-4">
        {step === 1 &&
        <section className={panel} aria-labelledby={`${prefix}-source`}>
          <h2 id={`${prefix}-source`} ref={stepHeading} tabIndex={-1} className={heading}>Attach a module source</h2>
          <label htmlFor={`${prefix}-file`} className="block text-sm font-medium">DOCX module source</label>
          <input id={`${prefix}-file`} ref={picker} type="file" accept=".docx" disabled={pending === 'publish'} onChange={chooseSource}
            aria-describedby={`${prefix}-source-help`} className={`block min-h-11 w-full min-w-0 rounded-lg border border-input bg-background text-sm file:mr-2 file:min-h-11 file:border-0 file:bg-secondary file:px-3 file:font-semibold file:text-secondary-foreground ${focus}`} />
          <p id={`${prefix}-source-help`} className={hint}>Selecting a DOCX checks its title and section headings. Replacing or removing the source resets this plan and review.</p>
          {appendTargetId && <p className="rounded-lg bg-secondary p-3 text-sm text-secondary-foreground">Adding activities to an existing private draft. Reattach the DOCX; source files are not retained.</p>}
          {fileName && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary p-2 text-secondary-foreground">
            <p className="min-w-0 px-1 text-sm">Selected file: <strong>{fileName}</strong></p>
            <button className={secondary} type="button" disabled={pending === 'publish'} onClick={removeSource}>Remove source</button>
          </div>}
          {preview && <p className={hint}>{sections.length} sections detected in <strong>{preview.title}</strong>.</p>}
          <button className={primary} type="button" disabled={!sections.length || pending !== null} onClick={() => navigateStep(2)}>Continue to plan</button>
          {appendTargetId && <button className={secondary} type="button" disabled={pending !== null} onClick={cancelAppend}>Cancel and return to draft</button>}
          {listModules && <section className="mt-6 space-y-3 border-t border-border pt-4" aria-labelledby={`${prefix}-your-modules`}>
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 id={`${prefix}-your-modules`} className="text-lg font-semibold">Your modules</h3><button type="button" className={secondary} disabled={pending !== null || appendTargetId !== null} onClick={refreshModules}>Load modules</button></div>
            {modulesError && <p role="alert" className="text-sm text-destructive">{modulesError}</p>}
            {modules.length > 0 && <ul className="divide-y divide-border" aria-label="Your modules">{modules.map(module => <li key={module.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><span className="font-medium">{module.title} <span className={hint}>({module.state})</span></span>{module.state === 'published'
              ? <button type="button" className={primary} disabled={pending !== null || appendTargetId !== null} onClick={() => openExisting(module.id, true)}>Edit published</button>
              : <button type="button" className={secondary} disabled={pending !== null || appendTargetId !== null} onClick={() => openExisting(module.id, false)}>Open draft</button>}</li>)}</ul>}
          </section>}
        </section>}
        {step === 2 && <div className="builder-plan">
        <section className={panel} aria-labelledby={`${prefix}-sections`}>
          <h2 id={`${prefix}-sections`} ref={stepHeading} tabIndex={-1} className={heading}>Review the extracted sections</h2>
          {preview && <p className="text-sm font-semibold">{preview.title}</p>}
          {sections.length === 0 ? <p className={`rounded-lg border border-dashed border-border bg-muted p-3 ${hint}`}>
            {pending === 'inspect' ? 'Checking for section headings.' : preview ? 'No sections were detected. Choose a DOCX with section headings.' : 'Attach a DOCX to see its sections here.'}
          </p> : <>
            <p className={hint}>Select a section to set activity counts and optionally activate Conversation or Writing.</p>
            <ul className="grid gap-2 sm:grid-cols-2" aria-label="Detected sections">
              {sections.map(section => <li key={section.id} className="min-w-0">
                <button ref={section.id === selectedId ? sectionTrigger : undefined} type="button" aria-pressed={section.id === selectedId} aria-haspopup="dialog"
                  className={`${secondary} flex w-full items-center justify-between gap-2 text-left aria-pressed:border-primary aria-pressed:bg-secondary`}
                  onClick={() => openSection(section)}>
                  <span className="min-w-0">{sectionName(section)}</span>{' '}
                  <span className={`${hint} text-right tabular-nums`}>{(sectionTotals.get(section.id) ?? 0n) + BigInt(objectiveIds.has(section.id))} planned</span>
                </button>
              </li>)}
            </ul>
            <dialog ref={sectionDialog} aria-labelledby={`${prefix}-dialog-title`} className="section-plan-dialog fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto bg-background p-0 text-foreground backdrop:bg-black/60" onCancel={event => { event.preventDefault(); closeSection(false); }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeSection(false); } }}>
              {editingSection && <div className="mx-auto flex min-h-dvh w-full max-w-7xl flex-col p-4 sm:p-6">
                <header className="flex items-start justify-between gap-4 border-b border-border pb-4"><div><h2 id={`${prefix}-dialog-title`} className="text-2xl font-semibold">Plan {sectionName(editingSection)}</h2><p className={hint}>Review this section and set its activity counts.</p>{editingSection.objective?.text && <p className="mt-2 text-sm text-muted-foreground">Objective: {editingSection.objective.text}{editingSection.objective.mode === 'general' ? '' : ` (${editingSection.objective.mode})`}</p>}</div><button type="button" className={secondary} disabled={pending !== null} onClick={() => closeSection(false)}>Cancel</button></header>
                <div className="grid flex-1 gap-5 py-5 md:grid-cols-2">
                  <section className="min-h-0 space-y-2"><h3 className="text-lg font-semibold">Extracted section text</h3><textarea className={`min-h-[55dvh] w-full rounded-lg border border-input bg-card p-4 text-base ${focus}`} disabled={pending !== null} aria-label="Extracted section text" value={workingText} onChange={event => setWorkingText(event.currentTarget.value)} /><p className={hint}>Your edits stay in this plan and do not change the DOCX.</p></section>
                  <section className="space-y-3"><h3 className="text-lg font-semibold">Activity counts</h3><p id={`${prefix}-count-help`} className={hint}>Enter whole numbers. Zero skips that activity type.</p><table className="w-full table-fixed text-left text-sm" aria-describedby={`${prefix}-count-help`}><thead><tr className="border-b border-border"><th scope="col" className="pb-2 pr-2">Activity type</th><th scope="col" className="w-24 pb-2 text-right">Count</th></tr></thead><tbody>{activityTypes.map(type => { const id = `${prefix}-dialog-${type}`; return <tr key={type} className="border-b border-border"><th scope="row" className="py-2 pr-2 font-medium"><div className="flex items-center gap-1"><ActivityHelp type={type} label={activityLabels[type]} /><label htmlFor={id}>{activityLabels[type]}</label></div></th><td className="py-1 text-right"><input id={id} type="text" inputMode="numeric" autoComplete="off" disabled={pending !== null} className={`min-h-11 w-full rounded-lg border border-input bg-background px-2 text-right text-base tabular-nums ${focus}`} value={workingCounts[type] ?? '0'} onChange={event => setWorkingCounts(previous => ({ ...previous, [type]: event.currentTarget.value }))} /></td></tr>; })}{objectiveRow}</tbody></table>{invalidType && <p className="text-sm text-destructive" role="alert">Enter a nonnegative whole number for {activityLabels[invalidType]}.</p>}<p className="text-sm font-semibold" role="status">Section total: {Object.values(workingCounts).reduce((sum, value) => sum + (Number(value) || 0), Number(workingObjectiveEnabled))}</p></section>
                </div><footer className="flex justify-end border-t border-border pt-4"><button className={primary} type="button" disabled={pending !== null} onClick={() => closeSection(true)}>Save section</button></footer>
              </div>}
            </dialog>
          </>}
        </section>
        <section className={panel} aria-labelledby={`${prefix}-plan`}>
          <h2 id={`${prefix}-plan`} className={heading}>Generation plan</h2>
          <fieldset className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2" disabled={pending !== null}>
            <legend className="px-1 text-sm font-semibold">General settings</legend>
            <label className="grid gap-1 text-sm font-medium">Activity difficulty
              <select className="min-h-11 rounded-lg border border-input bg-background px-3" value={difficulty} onChange={event => setDifficulty(event.currentTarget.value as typeof difficulty)}>
                <option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">Target English level
              <select className="min-h-11 rounded-lg border border-input bg-background px-3" value={englishLevel} onChange={event => setEnglishLevel(event.currentTarget.value as typeof englishLevel)}>
                {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const).map(level => <option key={level} value={level}>{level}</option>)}
              </select>
            </label>
          </fieldset>
          <div className="grid grid-cols-2 gap-2 text-sm font-semibold" role="status">
            <p className="rounded-lg bg-muted p-2">Sections detected: {sections.length}</p>
            <p className="rounded-lg bg-secondary p-2 text-secondary-foreground">Activities planned: {plannedTotal.toString()} <span className="block text-xs font-normal">{objectiveCount} objective practice{objectiveCount === 1 ? '' : 's'} counted separately</span></p>
          </div>
          {plannedTotal > 0n && <ul className="divide-y divide-border text-sm" aria-label="Plan by section">
            {sections.map((section, index) => {
              const count = sectionTotals.get(section.id) ?? 0n;
              return <li key={section.id} className="py-2">
                <p className="font-semibold">{sectionName(section)}: {(count + BigInt(objectiveIds.has(section.id))).toString()} planned</p>
                {section.objective?.mode !== 'general' && section.objective && <p className={hint}>Objective: {section.objective.text}</p>}
                {count > 0n && <ul className={hint}>{activityTypes.filter(type => plan[index].counts[type]).map(type =>
                  <li key={type}>{activityLabels[type]}: {plan[index].counts[type]}</li>)}</ul>}
              </li>;
            })}
          </ul>}
          <p className={hint} id={`${prefix}-ai-note`}>Generating a draft sends the selected section text to the configured AI provider. This happens only when you choose Generate draft. Limit: 5 activities per type and section, 12 per section, 48 per draft, and 24 distinct illustrations per draft.</p>
          <button className={`${primary} w-full`} type="button" disabled={!canGenerate || Boolean(appendTargetId && !appendActivities)} aria-describedby={`${prefix}-ai-note`} onClick={generateDraft}>{appendTargetId ? 'Add activities to draft' : 'Generate draft'}</button>
          {appendTargetId && plan.some(entry => total(entry.counts) > 0n && !appendPlan.some(allowed => allowed.sectionId === entry.sectionId)) && <p className={hint} role="status">Only sections already in this draft can receive activities. Counts for other DOCX sections are ignored.</p>}
          <div className="flex flex-wrap gap-2">
            <button className={secondary} type="button" disabled={pending !== null} onClick={() => navigateStep(1)}>Back to source</button>
            {appendTargetId && <button className={secondary} type="button" disabled={pending !== null} onClick={cancelAppend}>Cancel and return to draft</button>}
            {review && <button className={secondary} type="button" disabled={pending !== null} onClick={() => navigateStep(3)}>Return to draft</button>}
          </div>
          {invalidReviewedText && <p className="text-sm text-destructive" role="alert">Sections with planned activities need between 1 and 12,000 characters of text.</p>}
          {exceedsLimits && <p className={hint} role="alert">Reduce the activity counts to stay within the draft limits.</p>}
           {preview && sections.length > 0 && plannedTotal === 0n && <p className={hint}>Set at least one activity count above zero to generate a draft.</p>}
        </section>
      </div>}

        {step === 3 && review && <section className={panel} aria-labelledby={`${prefix}-review`}>
          <header>
            <h2 id={`${prefix}-review`} ref={stepHeading} tabIndex={-1} className={heading}>{review.published ? 'Published module' : 'Edit your draft'}</h2>
            <p className={hint}>{review.draft.title}</p>
          </header>
          <p className={hint}>Generated activities: {review.draft.sections.reduce((sum, section) => sum + total(section.counts) + BigInt(Boolean(section.practice)), 0n).toString()}</p>
          <div className="builder-draft">
            <aside className="builder-draft-nav">
              <label className="grid gap-1 text-sm font-medium">Draft section
                <select className="min-h-11 rounded-lg border border-input bg-background px-3" value={draftSection?.id ?? ''} disabled={pending !== null || isDirty}
                  onChange={event => { if (leaveEditor()) { setActiveSectionId(event.currentTarget.value); setActiveActivityId(null); } }}>
                  {review.draft.sections.map(section => <option key={section.id} value={section.id}>{sectionName(section)}</option>)}
                </select>
              </label>
              <nav className="grid gap-2" aria-label="Draft activities">
                {draftActivities.map((activity, index) => <button className={`${secondary} text-left aria-pressed:border-primary aria-pressed:bg-secondary`} key={activity.id} type="button"
                  aria-pressed={draftActivity?.id === activity.id} disabled={pending !== null || isDirty}
                  onClick={() => { if (leaveEditor()) setActiveActivityId(activity.id); }}>
                  <span className="block">{index + 1}. {activityLabels[activity.type as ActivityType]}</span>
                  <span className={`${hint} block line-clamp-2`}>{activity.prompt}</span>
                </button>)}
              </nav>
              {isDirty && <p className={hint} role="status">Save or discard changes to choose another activity.</p>}
            </aside>
            <div className="min-w-0 space-y-4">
            {draftSection?.practice && <section className="space-y-2 rounded-lg border border-border bg-muted p-4" aria-label="Objective practice preview">
              <h3 className="font-semibold">{draftSection.practice.mode === 'writing' ? 'Writing practice' : 'Speaking practice'}</h3>
              <p>{draftSection.practice.prompt}</p>
              {draftSection.practice.mode === 'writing' ? <><h4 className="text-sm font-medium">Requirements</h4><ul className="list-inside list-disc">{draftSection.practice.requirements.map((item, index) => <li key={index}>{item}</li>)}</ul></>
                : <><h4 className="text-sm font-medium">Vocabulary</h4><dl className="grid gap-1">{draftSection.practice.vocabulary.map((item, index) => <div key={index}><dt className="font-medium">{item.word}</dt><dd>{item.definition}</dd></div>)}</dl></>}
            </section>}
            {draftActivity ? <div className="min-w-0"><DraftActivityEditor key={draftActivity.id} activity={draftActivity} disabled={review.published || pending !== null}
              onDirtyChange={dirty => setDirtyActivityIds(previous => {
                if (previous.has(draftActivity.id) === dirty) return previous;
                const next = new Set(previous);
                if (dirty) next.add(draftActivity.id); else next.delete(draftActivity.id);
                return next;
              })}
              onSave={saveActivityEdit} />{!review.published && removeActivity && <button className={`${secondary} mt-3 border-destructive text-destructive`} type="button" disabled={pending !== null || isDirty} onClick={() => deleteActivity(draftActivity.id)}>Remove activity</button>}</div> : !draftSection?.practice && <p className={hint}>No activities in this section.</p>}
            </div>
          </div>
          {!review.published && <p className={hint} id={`${prefix}-publish-note`}>Not visible to students until you publish.</p>}
        </section>}
        {step === 3 && review && <div className="flex flex-wrap justify-between gap-2">
          <button className={secondary} type="button" disabled={pending !== null} onClick={() => navigateStep(2)}>Back to plan</button>
          {!review.published && <div className="flex gap-2">{appendActivities && <button className={secondary} type="button" disabled={pending !== null || isDirty} onClick={beginAppend}>Add from DOCX</button>}<button className={primary} type="button" aria-describedby={`${prefix}-publish-note`} disabled={pending !== null || isDirty} onClick={publishDraft}>Publish module</button></div>}
        </div>}
        <p role="status" className={`${hint} empty:sr-only`}>{status}</p>
        {error && <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm font-medium text-destructive">{error}</p>}
    </div>
  </div>;
}
