import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AudioLines, ChevronLeft, ChevronRight, Eye, MessagesSquare, Plus } from 'lucide-react';
import { authSession } from '../../auth-session';
import { Button } from '../../components/ui/button';
import { RoleHeader } from '../auth/RoleHeader';
import { LanguagePracticeClient, LanguagePracticeClientError, LANGUAGE_PRACTICE_LEVELS, LANGUAGE_PRACTICE_DURATIONS, LANGUAGE_PRACTICE_DIFFICULTIES, type CreatePractice } from '../language-practice/language-practice-client';
import { safeText, validateCreatePractice, validatePracticeImage } from '../language-practice/practice-contract';
import { difficultyLabel } from '../language-practice/practice-preferences';
import { PracticeCardPreview } from '../language-practice/PracticeCardPreview';
import { parseActivityConfiguration, type ActivityConfiguration } from '../language-practice/activity-configuration';
import { TeacherPracticesDialog } from './TeacherPracticesDialog';

const steps = [
  { title: 'Theme & type', description: 'Choose what students will talk about and how they’ll respond.' },
  { title: 'Context & settings', description: 'Set the scene and choose settings that stay fixed for students.' },
  { title: 'Requirements', description: 'Write what students should demonstrate in their response.' },
];
const modes = [
  { value: 'conversation', label: 'Conversation with an AI partner', detail: 'Students take turns speaking with an AI partner.', icon: MessagesSquare },
  { value: 'single-response', label: 'Single response assessment', detail: 'Students record one response and stop manually. It goes straight to the report, with no AI reply.', icon: AudioLines },
] as const;
const eyebrow = 'text-xs font-semibold tracking-widest uppercase text-primary';
const label = 'grid min-w-0 gap-2 text-sm font-medium';
const field = 'block min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-base text-foreground aria-invalid:border-destructive';
const hint = 'text-sm font-normal text-muted-foreground';
const alert = 'text-sm font-medium text-destructive';
const button = 'min-h-11 rounded-lg';
const headingId = (index: number) => `practice-step-${index}`;
const requirementId = (index: number) => `practice-requirement-${index}`;
const initialActivity = (): ActivityConfiguration => parseActivityConfiguration(undefined);

type SettingSuggestion = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; setting: string };

function supportsContext(field: 'aiRole' | 'location', activity: ActivityConfiguration) {
  try { parseActivityConfiguration({ ...initialActivity(), [field]: activity[field] }); return true; }
  catch { return false; }
}

export function TeacherPracticesView({ moduleEntry }: { moduleEntry?: ReactNode } = {}) {
  const client = useMemo(() => new LanguagePracticeClient(authSession), []);
  const [catalogueVersion, setCatalogueVersion] = useState(0);
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState('');
  const [activity, setActivity] = useState(initialActivity);
  const [setup, setSetup] = useState<CreatePractice['setup']>({ level: 'A1', durationMinutes: 5, difficulty: 'medium' });
  const [image, setImage] = useState<File | undefined>();
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const [imageError, setImageError] = useState('');
  const [suggestion, setSuggestion] = useState<SettingSuggestion | null>(null);
  const suggestionRequest = useRef<symbol | null>(null);
  const [requirements, setRequirements] = useState(['']);
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState<{ id: string; message: string } | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const previewTrigger = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  const nextFocus = useRef('');
  const pending = useRef(false);
  const single = activity.mode === 'single-response';
  const imageUrl = preview?.file === image ? preview?.url : undefined;
  const imageLoading = !!image && !imageUrl;

  function focusField(id: string) {
    form.current?.querySelector<HTMLElement>(`#${id}`)?.focus();
  }
  useEffect(() => {
    if (nextFocus.current) {
      form.current?.querySelector<HTMLElement>(`#${nextFocus.current}`)?.focus();
      nextFocus.current = '';
    }
  }, [step, requirements]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 52rem)');
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches && dialog.current?.open) dialog.current.close();
    }
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);
  useEffect(() => () => { suggestionRequest.current = null; }, []);
  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image);
    const cover = new Image();
    let active = true;
    cover.src = url;
    cover.decode().then(() => {
      if (active) setPreview({ file: image, url });
    }, () => {
      if (active) reportImageError();
    });
    return () => { active = false; URL.revokeObjectURL(url); };
  }, [image]);

  function clearFeedback() { setValidation(null); setError(''); setMessage(''); }
  function clearSuggestion() {
    suggestionRequest.current = null;
    setSuggestion(null);
  }
  function reportImageError() {
    clearSuggestion();
    setImage(undefined); setPreview(null);
    setImageError('This image could not be displayed. Choose another image or remove it.');
  }
  async function suggestSetting() {
    if (step !== 1 || single || !image || !imageUrl || pending.current || suggestionRequest.current) return;
    const request = Symbol();
    suggestionRequest.current = request;
    setSuggestion({ status: 'loading' });
    try {
      const setting = await client.suggestPracticeSetting(image);
      if (suggestionRequest.current === request) setSuggestion({ status: 'ready', setting });
    } catch {
      if (suggestionRequest.current === request) setSuggestion({ status: 'failed' });
    } finally {
      if (suggestionRequest.current === request) suggestionRequest.current = null;
    }
  }
  function finishSuggestion(accept: boolean) {
    if (suggestion?.status !== 'ready') return;
    if (accept) {
      const { setting } = suggestion;
      setActivity(current => ({ ...current, location: setting }));
      clearFeedback();
    }
    clearSuggestion();
    focusField('practice-location');
  }
  function removeImage(restoreFocus = true) {
    clearSuggestion();
    setImage(undefined); setPreview(null); setImageError('');
    if (imagePicker.current) {
      imagePicker.current.value = '';
      if (restoreFocus) imagePicker.current.focus();
    }
  }
  function chooseImage(file: File | undefined) {
    if (pending.current) return;
    clearSuggestion(); clearFeedback(); setImage(undefined); setPreview(null); setImageError('');
    if (!file) return;
    try { validatePracticeImage(file); setImage(file); }
    catch { setImageError('Choose a JPEG, PNG or WebP image no larger than 2 MiB, or remove it.'); }
  }
  function goToStep(index: number) {
    if (pending.current) return;
    clearSuggestion(); clearFeedback(); nextFocus.current = headingId(index); setStep(index);
  }
  function reject(id: string, message: string) { setValidation({ id, message }); focusField(id); }
  function openPreview() {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    setPreviewOpen(true);
  }
  function closePreview() {
    setPreviewOpen(false);
    if (window.matchMedia('(min-width: 52rem)').matches) focusField(headingId(step));
    else previewTrigger.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    if (step === 0) {
      if (!safeText(title.trim(), 120)) return reject('practice-theme', 'Enter a conversation theme.');
      return goToStep(1);
    }
    if (step === 1) {
      const invalid = (['aiRole', 'location'] as const).find(key => !supportsContext(key, activity));
      if (invalid) return single
        ? reject(headingId(step), 'Go back and switch to conversation mode to correct unsupported characters in the saved role or setting.')
        : reject(`practice-${invalid}`, 'Remove unsupported characters from the role or setting.');
      if (imageError) { imagePicker.current?.focus(); return; }
      if (imageLoading) return reject('practice-cover', 'The cover is still loading. Try again in a moment.');
      return goToStep(2);
    }
    const invalid = requirements.findIndex(requirement => !safeText(requirement.trim(), 500));
    if (invalid !== -1) return reject(requirementId(invalid), 'Complete each requirement with valid text, or remove any empty ones.');
    if (imageError || imageLoading) { goToStep(1); return; }
    const input = { title: title.trim(), setup, activity, parameters: requirements.map(requirement => ({ requirement: requirement.trim() })) };
    try { validateCreatePractice(input); }
    catch { setError('Check the theme, activity settings and requirements, then try again.'); return; }
    pending.current = true; setBusy(true); clearFeedback();
    try {
      await client.createPractice(input, image);
      removeImage(false);
      setActivity(initialActivity()); setTitle(''); setRequirements(['']);
      nextFocus.current = headingId(0); setStep(0);
      setMessage('Practice created and available to all students.');
      setCatalogueVersion(value => value + 1);
    } catch (failure) {
      setError(failure instanceof LanguagePracticeClientError ? failure.message : 'The practice was not confirmed. Try again.');
    } finally { pending.current = false; setBusy(false); }
  }

  const errorText = (id: string) => validation && <p id={id} className={alert} role="alert">{validation.message}</p>;
  const header = (index: number) => <header className="mb-6 space-y-1">
    <p className={eyebrow}>Step {index + 1} of {steps.length}</p>
    <h2 tabIndex={-1} id={headingId(index)} className="scroll-mt-20 text-2xl font-semibold tracking-tight sm:text-3xl">{steps[index].title}</h2>
    <p className="text-muted-foreground">{steps[index].description}</p>
  </header>;
  const draft = <div className="relative min-w-0 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className={eyebrow}>Student view</p><span className="inline-flex items-center gap-2 rounded-full bg-secondary px-2 py-1 text-xs font-semibold text-primary"><span className="size-1.5 rounded-full bg-current" aria-hidden="true" />Live draft</span></div>
    <p className="rounded-lg bg-muted px-3 py-2 text-sm font-medium text-primary">{single ? modes[1].label : modes[0].label}</p>
    {single && <p className={`mt-2 ${hint}`}><strong className="text-foreground">Recording safety limit:</strong> 10 minutes · stop manually. Response requirements are shown below.</p>}
    {/* The shared card's duration and conversational heading don't apply to single responses. */}
    <div className={`[&>section]:rounded-none [&>section]:border-0 [&>section]:bg-transparent [&>section]:p-0 [&>section]:pt-3 [&>section]:shadow-none [&>section]:backdrop-blur-none [&_article]:border-border [&_article]:p-3 [&_dl]:rounded-lg [&_dl]:bg-muted [&_dl]:p-3 ${single ? '[&_dl>div:last-child]:hidden [&_h4]:hidden' : ''}`}>
      <PracticeCardPreview title={title} setup={setup} requirements={requirements}
        imageUrl={imageUrl}
        onImageError={reportImageError} />
    </div>
  </div>;

  return <main className="authenticated-page [overflow-wrap:anywhere]">
    <div className="w-full min-w-0">
      <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-b-lg bg-background py-2 min-[52rem]:static min-[52rem]:bg-transparent">
        <p className={eyebrow}>Teacher workspace / Your practices</p>
        <Button ref={previewTrigger} type="button" variant="outline" className={`${button} bg-card min-[52rem]:hidden`} aria-haspopup="dialog" aria-controls="practice-preview-dialog" onClick={openPreview}><Eye aria-hidden="true" />Student preview</Button>
      </div>
      <RoleHeader title="Create practice" description="Set up a speaking activity and see what students will see as you go." />
      {moduleEntry}
      <nav aria-label="Creation steps" className="mb-6">
        <ol className="grid grid-cols-3 gap-2 sm:gap-3">
          {steps.map(({ title: name }, index) => <li key={name} className="min-w-0">
            <button type="button" aria-current={step === index ? 'step' : undefined} disabled={index >= step || busy} onClick={() => goToStep(index)}
              className="flex h-full min-h-14 w-full flex-col items-center justify-center gap-1 rounded-lg border border-border bg-card px-1 py-2 text-center text-xs font-semibold text-muted-foreground enabled:text-primary enabled:hover:bg-secondary aria-[current=step]:border-primary aria-[current=step]:bg-secondary aria-[current=step]:text-primary sm:flex-row sm:justify-start sm:gap-3 sm:px-3 sm:text-left sm:text-sm">
              <span className={`grid size-6 shrink-0 place-items-center rounded-full sm:size-7 ${index === step ? 'bg-primary text-primary-foreground' : 'bg-muted'}`} aria-hidden="true">{index + 1}</span>{name}
            </button>
          </li>)}
        </ol>
      </nav>
      <div className="grid min-w-0 items-start gap-6 min-[52rem]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <form ref={form} className="min-w-0 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-6 lg:p-8" aria-label="Create practice" aria-busy={busy} noValidate onSubmit={submit}>
          <section aria-labelledby={headingId(0)} hidden={step !== 0}>
            {header(0)}
            <div className="grid gap-4">
              <label className={label}>Conversation theme<input id="practice-theme" className={field} placeholder="e.g. Ordering at a café" required maxLength={120} value={title}
                aria-invalid={validation?.id === 'practice-theme' || undefined} aria-describedby="practice-theme-error" onChange={event => { setTitle(event.target.value); clearFeedback(); }} /></label>
              {errorText('practice-theme-error')}
              <fieldset className="min-w-0"><legend className="mb-2 text-sm font-semibold">Activity mode</legend>
                <div className="grid gap-3 min-[36rem]:grid-cols-2">
                  {modes.map(({ value, label: name, detail, icon: Icon }) => <label key={value} className="relative grid min-w-0 content-start gap-2 rounded-lg border border-border p-3 pr-8 text-sm font-semibold has-checked:border-primary has-checked:bg-secondary">
                    <input type="radio" name="practice-mode" value={value} checked={activity.mode === value} aria-labelledby={`practice-mode-${value}`} aria-describedby={`practice-mode-${value}-hint`}
                      className="absolute top-3 right-3 size-4 accent-primary" onChange={() => { clearSuggestion(); setActivity(current => ({ ...current, mode: value })); clearFeedback(); }} />
                    <Icon className="size-5 text-primary" aria-hidden="true" />
                    <span id={`practice-mode-${value}`}>{name}</span><span id={`practice-mode-${value}-hint`} className={hint}>{detail}</span>
                  </label>)}
                </div>
              </fieldset>
            </div>
          </section>
          <section aria-labelledby={headingId(1)} hidden={step !== 1}>
            {header(1)}
            <div className="mb-4 border-b border-border pb-4">
              <fieldset className="grid min-w-0 gap-3"><legend className="mb-2 text-sm font-semibold">Cover image (optional)</legend>
                <label className={label}>JPEG, PNG or WebP · up to 2 MiB
                  <input id="practice-cover" ref={imagePicker} className={field} type="file" accept="image/jpeg,image/png,image/webp" aria-invalid={!!imageError || undefined}
                    aria-describedby={imageError || (imageLoading && validation?.id === 'practice-cover') ? 'practice-cover-error' : undefined} onChange={event => chooseImage(event.target.files?.[0])} />
                </label>
                {imageError ? <p id="practice-cover-error" className={alert} role="alert">{imageError}</p> : imageLoading && <p className={hint} role="status">Checking the selected cover…</p>}
                {!imageError && imageLoading && validation?.id === 'practice-cover' && errorText('practice-cover-error')}
                {(!single || image || imageError) && <div role="group" aria-label="Cover image actions" className="flex min-w-0 items-stretch gap-2">
                  {!single && <Button type="button" variant="default" className={`${button} min-w-0 shrink whitespace-normal py-2 text-left`}
                    aria-description="Sends this image to OpenAI only when activated." disabled={!imageUrl || suggestion?.status === 'loading'} onClick={suggestSetting}><span>Suggest setting from image</span><span className="shrink-0 rounded bg-white/15 px-1 text-xs">OpenAI</span></Button>}
                  {(image || imageError) && <Button type="button" variant="destructive" className={`${button} min-w-0 shrink whitespace-normal py-2`} onClick={() => { clearFeedback(); removeImage(); }}>Remove image</Button>}
                </div>}
                {!single && suggestion?.status === 'loading' && <p role="status" className={hint}>Suggesting a setting…</p>}
                {!single && suggestion?.status === 'failed' && <p role="alert" className={alert}>Could not suggest a setting. Try again or enter one yourself.</p>}
              </fieldset>
            </div>
            {!single && <fieldset className="grid min-w-0 gap-4 pb-4"><legend className="mb-2 text-sm font-semibold">Activity context</legend>
              <label className={label}>Who is the AI? (role)<textarea id="practice-aiRole" className={field} rows={2} maxLength={500} value={activity.aiRole} placeholder="e.g. A barista taking the learner’s order"
                aria-invalid={validation?.id === 'practice-aiRole' || undefined} aria-describedby="practice-context-error" onChange={event => { setActivity({ ...activity, aiRole: event.target.value }); clearFeedback(); }} /></label>
              <label className={label}>Where are we? (setting)<textarea id="practice-location" className={field} rows={2} maxLength={1000} value={activity.location} placeholder="e.g. A café during the morning rush"
                aria-invalid={validation?.id === 'practice-location' || undefined} aria-describedby="practice-context-error" onChange={event => { setActivity({ ...activity, location: event.target.value }); clearFeedback(); }} /></label>
              {suggestion?.status === 'ready' && <div className="grid gap-2 rounded-lg border border-border bg-muted p-3">
                <p role="status" className="text-sm"><strong>Suggested setting:</strong> {suggestion.setting}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" className={button} onClick={() => finishSuggestion(true)}>{activity.location.trim() ? 'Replace setting with suggestion' : 'Use suggestion'}</Button>
                  <Button type="button" variant="ghost" className={button} onClick={() => finishSuggestion(false)}>Dismiss suggestion</Button>
                </div>
              </div>}
              <p className={hint}>Role and setting guide the AI conversation. Add anything students need to see as a requirement in step 3.</p>
            </fieldset>}
            {validation && validation.id !== 'practice-cover' && errorText('practice-context-error')}
            <div className={single ? '' : 'border-t border-border pt-4'}>
              <fieldset className="grid min-w-0 gap-3"><legend className="mb-2 text-sm font-semibold">Fixed settings</legend>
                <div className={`grid gap-3 ${single ? 'min-[36rem]:grid-cols-2' : 'min-[36rem]:grid-cols-3'}`}>
                  <label className={label}>CEFR target level<select className={field} value={setup.level} onChange={event => { setSetup({ ...setup, level: event.target.value as CreatePractice['setup']['level'] }); clearFeedback(); }}>{LANGUAGE_PRACTICE_LEVELS.map(value => <option key={value}>{value}</option>)}</select></label>
                  <label className={label}>Task difficulty<select className={field} value={setup.difficulty} onChange={event => { setSetup({ ...setup, difficulty: event.target.value as CreatePractice['setup']['difficulty'] }); clearFeedback(); }}>{LANGUAGE_PRACTICE_DIFFICULTIES.map(value => <option key={value} value={value}>{difficultyLabel(value)}</option>)}</select></label>
                  {!single && <label className={label}>Conversation duration<select className={field} value={setup.durationMinutes} onChange={event => { setSetup({ ...setup, durationMinutes: Number(event.target.value) as CreatePractice['setup']['durationMinutes'] }); clearFeedback(); }}>{LANGUAGE_PRACTICE_DURATIONS.map(value => <option key={value} value={value}>{value} minutes</option>)}</select></label>}
                </div>
                <p className={hint}>Difficulty is fixed task demand, not assessed proficiency. It does not change the CEFR target.</p>
                {single && <p className="rounded-lg bg-muted p-3 text-sm text-secondary-foreground"><strong>No conversation timer.</strong> Students stop recording manually. Technical maximum: 10 minutes / 32 MiB.</p>}
              </fieldset>
            </div>
          </section>
          <section aria-labelledby={headingId(2)} hidden={step !== 2}>
            {header(2)}
            <fieldset disabled={busy} className="grid min-w-0 gap-3"><legend className="mb-2 text-sm font-semibold">{single ? 'Response requirements' : 'Conversational requirements'} (1–20)</legend>
              <p className={hint} id="practice-requirements-hint">Write one goal per requirement. Add at least one before creating the practice.</p>
              {requirements.map((value, index) => <div key={index} className="grid min-w-0 gap-2 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={requirementId(index)} className="text-sm font-semibold">Requirement {index + 1}</label>
                  <Button type="button" variant="ghost" className="rounded-lg text-primary" aria-label={`Remove requirement ${index + 1}`} disabled={requirements.length === 1 || busy} onClick={() => {
                    clearFeedback(); nextFocus.current = requirementId(Math.min(index, requirements.length - 2));
                    setRequirements(current => current.filter((_, at) => at !== index));
                  }}>Remove</Button>
                </div>
                <textarea id={requirementId(index)} className={field} rows={2} required maxLength={500} value={value}
                  placeholder={single ? 'e.g. Compare two scenes and explain your preference.' : 'e.g. Ask for a recommendation before ordering.'}
                  aria-invalid={validation?.id === requirementId(index) || undefined} aria-describedby="practice-requirements-hint practice-requirements-error"
                  onChange={event => { setRequirements(current => current.map((item, at) => at === index ? event.target.value : item)); clearFeedback(); }} />
              </div>)}
              <Button type="button" variant="outline" className={`${button} justify-self-start`} disabled={requirements.length >= 20 || busy} onClick={() => {
                clearFeedback(); nextFocus.current = requirementId(requirements.length); setRequirements(current => [...current, '']);
              }}><Plus aria-hidden="true" />Add requirement</Button>
              {errorText('practice-requirements-error')}
            </fieldset>
          </section>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            {step > 0 && <Button type="button" variant="outline" className={button} disabled={busy} onClick={() => goToStep(step - 1)}><ChevronLeft aria-hidden="true" />Back</Button>}
            <Button type="submit" className={`${button} ml-auto`} disabled={busy}>{busy ? 'Creating…' : step === 2 ? 'Create practice' : <>Continue<ChevronRight aria-hidden="true" /></>}</Button>
          </div>
          {error && <p className={`mt-3 ${alert}`} role="alert">{error}</p>}
          {message && <p className="mt-3 rounded-lg bg-secondary p-3 text-sm text-secondary-foreground" role="status">{message}</p>}
        </form>
        <aside className="sticky top-6 hidden max-h-[calc(100dvh-3rem)] min-w-0 overflow-auto rounded-2xl min-[52rem]:block" aria-label="Live preview">{!previewOpen && draft}</aside>
      </div>
      <div className="mt-6"><TeacherPracticesDialog catalogueVersion={catalogueVersion} /></div>
      <dialog id="practice-preview-dialog" ref={dialog} onClose={closePreview} aria-labelledby="practice-preview-heading"
        className="fixed inset-0 m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-lg overflow-auto rounded-2xl border border-border bg-card text-card-foreground backdrop:bg-foreground/55">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
          <h2 id="practice-preview-heading" className={eyebrow}>Preview the draft</h2>
          <Button type="button" variant="outline" className={button} onClick={() => dialog.current?.close()}>Close</Button>
        </header>
        {previewOpen && <div className="p-3">{draft}</div>}
      </dialog>
    </div>
  </main>;
}
