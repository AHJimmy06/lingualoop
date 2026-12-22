import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, ChevronDown, LogOut, X } from 'lucide-react';
import { Dialog } from '@base-ui/react/dialog';
import { Select } from '@base-ui/react/select';
import { authSession } from '../../auth-session';
import { Button } from '../../components/ui/button';
import { LANGUAGE_PRACTICE_DIFFICULTIES, type PracticeDifficulty, type PracticeSetup } from './language-practice-client';
import { fetchPracticeOptions, type PracticeOptions } from './practice-options';
import { getPracticeScene } from './PracticeScene';
import { practiceDialogOrigin } from './practice-dialog-motion';
import { PracticeCatalogue, type ClaimPracticeStart } from './PracticeCatalogue';
import { PracticeSettingsDialog } from './PracticeSettingsDialog';
import { difficultyLabel, readPreferences, savePreferences, type PracticePreferences } from './practice-preferences';
import { createModuleClient } from '../modules/module-client';
import { StudentModulesView } from '../modules/StudentModulesView';

const modules = createModuleClient(authSession);

export function isPracticeSetupValid(options: PracticeOptions | null, level: string, topic: string, duration: number | null): boolean {
  return Boolean(options && options.levels.includes(level) && options.topics.some(item => item.code === topic) && options.durationsMinutes.includes(duration ?? 0));
}

export function DefaultTopicTiles({ options, difficulty, drafts, onDraftChange, onSelect, disabled = false }: {
  options: PracticeOptions; difficulty: PracticeDifficulty; drafts: Readonly<Partial<Record<string, PracticeDifficulty>>>;
  onDraftChange: (topic: string, difficulty: PracticeDifficulty) => void;
  onSelect: (topic: string, difficulty: PracticeDifficulty, trigger?: HTMLButtonElement) => void; disabled?: boolean;
}) {
  return <>
    {options.topics.map(item => <article key={item.code} className="relative isolate flex min-h-48 min-w-0 flex-col justify-end gap-2 overflow-hidden rounded-xl border bg-card p-3 shadow-sm sm:min-h-52 sm:p-4">
      <div>
        <img src={getPracticeScene(item.code).image} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
        <h4 className="text-lg font-semibold text-white sm:text-xl">{item.label}</h4>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-white sm:gap-2 sm:text-sm">
          <Select.Root<PracticeDifficulty> value={drafts[item.code] ?? difficulty} disabled={disabled} modal={false} onValueChange={value => {
            if (value !== null) onDraftChange(item.code, value);
          }}>
            <Select.Label>Difficulty<span className="sr-only"> for {item.label}</span></Select.Label>
            <Select.Trigger className="practice-difficulty-trigger flex min-h-11 items-center gap-1.5 rounded-lg border border-white/40 bg-black/45 px-2 py-2 font-semibold text-white backdrop-blur-sm outline-none transition-[background-color,border-color,scale] duration-150 enabled:hover:bg-black/65 data-popup-open:bg-black/70 motion-safe:enabled:active:scale-[.98] motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-60 sm:gap-2 sm:px-2.5">
              <Select.Value>{difficultyLabel(drafts[item.code] ?? difficulty)}</Select.Value>
              <Select.Icon className="transition-transform duration-150 data-popup-open:rotate-180 motion-reduce:transition-none"><ChevronDown className="size-3.5 sm:size-4" aria-hidden="true" /></Select.Icon>
            </Select.Trigger>
            <Select.Portal>
              <Select.Positioner sideOffset={6} align="start" alignItemWithTrigger={false} className="z-30 w-[max(var(--anchor-width),8.5rem)] max-w-[var(--available-width)]">
                <Select.Popup className="practice-difficulty-menu max-h-[var(--available-height)] origin-(--transform-origin) overflow-y-auto rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-xl outline-none transition-[opacity,scale] duration-240 ease-out data-starting-style:opacity-0 data-ending-style:opacity-0 motion-safe:data-starting-style:scale-[.9] motion-safe:data-ending-style:scale-[.9] motion-reduce:transition-none">
                  <Select.List className="grid gap-0.5">
                    {LANGUAGE_PRACTICE_DIFFICULTIES.map(variant => <Select.Item key={variant} value={variant} className="flex min-h-11 cursor-default items-center justify-between gap-2 rounded-lg px-2.5 text-sm font-medium outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-selected:bg-primary data-selected:text-primary-foreground data-selected:data-highlighted:bg-primary/90">
                      <Select.ItemText>{difficultyLabel(variant)}</Select.ItemText>
                      <Select.ItemIndicator><Check className="size-4" aria-hidden="true" /></Select.ItemIndicator>
                    </Select.Item>)}
                  </Select.List>
                </Select.Popup>
              </Select.Positioner>
            </Select.Portal>
          </Select.Root>
        </div>
        <button type="button" disabled={disabled} aria-label={`View details for ${item.label}`} onClick={event => onSelect(item.code, drafts[item.code] ?? difficulty, event.currentTarget)} className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-lg bg-primary px-2 py-2 text-xs font-semibold sm:px-3 sm:text-sm text-primary-foreground outline-none transition-colors motion-reduce:transition-none enabled:hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-60">
          View details <ArrowRight className="size-3 shrink-0 sm:size-4" aria-hidden="true" />
        </button>
      </div>
    </article>)}
  </>;
}

export function LanguagePracticeSetupView() {
  const navigate = useNavigate();
  const ownerId = authSession.profile?.ownerId ?? '';
  const [preferences, setPreferences] = useState(() => readPreferences(ownerId));
  const [options, setOptions] = useState<PracticeOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [topic, setTopic] = useState('');
  const [difficultyDrafts, setDifficultyDrafts] = useState<Partial<Record<string, PracticeDifficulty>>>({});
  const [detailsOrigin, setDetailsOrigin] = useState<ReturnType<typeof practiceDialogOrigin>>();
  const [practiceDetailsOpen, setPracticeDetailsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [starting, setStarting] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  const claimStart: ClaimPracticeStart = () => {
    if (pending.current || loggingOut || !mounted.current) return null;
    pending.current = true;
    setStarting(true);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      pending.current = false;
      if (mounted.current) setStarting(false);
    };
  };
  const [settingsMessage, setSettingsMessage] = useState('');
  const canStart = isPracticeSetupValid(options, preferences.level, topic, preferences.durationMinutes);
  async function loadOptions() {
    setLoading(true); setError('');
    try {
      const loaded = await fetchPracticeOptions(authSession);
      setOptions(loaded);
      setTopic(current => loaded.topics.some(item => item.code === current) ? current : loaded.topics[0]?.code ?? '');
      setPreferences(current => ({
        ...current,
        level: (loaded.levels.includes(current.level) ? current.level : loaded.levels[0]) as PracticeSetup['level'],
        durationMinutes: (loaded.durationsMinutes.includes(current.durationMinutes) ? current.durationMinutes : loaded.durationsMinutes[0]) as PracticeSetup['durationMinutes'],
      }));
    } catch { setOptions(null); setError('Practice options could not be loaded. Your setup has not been saved.'); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    mounted.current = true;
    void loadOptions();
    return () => { mounted.current = false; };
  }, []);
  function changeSettings(value: PracticePreferences) {
    if (pending.current || !options || !options.levels.includes(value.level) || !options.durationsMinutes.includes(value.durationMinutes) || !LANGUAGE_PRACTICE_DIFFICULTIES.includes(value.difficulty)) return;
    setPreferences(value);
    setSettingsMessage(savePreferences(ownerId, value) ? '' : 'Settings apply for this visit. Browser storage is unavailable; they may not be remembered.');
  }
  function startPractice() {
    if (!canStart || pending.current || loggingOut || !mounted.current) return;
    navigate('/language-practice/ready', { state: { ...preferences, topic } });
  }
  async function logout() {
    if (loggingOut || pending.current) return;
    setLoggingOut(true);
    const confirmed = await authSession.logout();
    authSession.clearLocal();
    navigate(confirmed ? '/login' : '/login?logout=unconfirmed', { replace: true });
  }
  return <main className="authenticated-page [overflow-wrap:anywhere]">
    <header className="mb-8 flex flex-wrap items-end justify-between gap-5 border-b border-slate-200/80 pb-6 sm:mb-9 sm:pb-7">
      <div className="min-w-0 break-words"><p className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-teal-800"><span className="size-2 rounded-full bg-teal-500 shadow-[0_0_0_4px_rgba(20,184,166,0.12)]" aria-hidden="true" />Your learning space</p><h1 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">Language Practice</h1><p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">Choose a conversation. Build confidence one turn at a time.</p></div>
      <div className="flex flex-wrap items-center gap-2"><Link className="app-history-link app-action" to="/language-practice/history">My history</Link><PracticeSettingsDialog options={options} value={preferences} onSave={changeSettings} disabled={starting || loggingOut} /><Button variant="outline" disabled={loggingOut || starting} onClick={() => void logout()}><LogOut className="size-4" aria-hidden="true" />{loggingOut ? 'Signing out…' : 'Log out'}</Button></div>
    </header>
    <section className="rounded-2xl border border-white/80 bg-white/90 p-4 shadow-lg shadow-slate-900/5 backdrop-blur sm:p-6" aria-labelledby="setup-title">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3"><div><h2 id="setup-title" className="text-xl font-semibold tracking-tight text-slate-900">Practices</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">Choose a conversation or a teacher-created practice. Each activity shows its settings and requirements before you start.</p></div><p className="rounded-full bg-teal-50 px-3 py-1.5 text-sm font-semibold text-teal-800 ring-1 ring-inset ring-teal-700/10">CEFR {preferences.level} · {preferences.durationMinutes} minutes</p></div>
      <StudentModulesView {...modules} embedded onOpenUnit={id => navigate(`/language-practice/modules?unit=${encodeURIComponent(id)}`)} />
      {settingsMessage && <p className="mb-4 text-sm text-muted-foreground" role="status">{settingsMessage}</p>}
      {loading && <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground" role="status">Loading available practice options…</p>}
      {!loading && error && <div role="alert"><p>{error}</p><Button className="mt-3" variant="outline" onClick={() => void loadOptions()}>Try again</Button></div>}
      {!loading && !error && options && <section aria-labelledby="base-practice-title">
        <h3 id="base-practice-title" className="mb-3 text-base font-semibold">Conversation topics</h3>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <DefaultTopicTiles options={options} difficulty={preferences.difficulty} drafts={difficultyDrafts} onDraftChange={(value, difficulty) => {
            if (!pending.current && !loggingOut) setDifficultyDrafts(current => ({ ...current, [value]: difficulty }));
          }} onSelect={(value, difficulty, trigger) => {
            if (pending.current || loggingOut) return;
            setDetailsOrigin(practiceDialogOrigin(trigger));
            setTopic(value);
            changeSettings({ ...preferences, difficulty });
            setPracticeDetailsOpen(true);
          }} disabled={starting || loggingOut} />
        </div>
      </section>}
      <section className="mt-7 border-t pt-5" aria-labelledby="teacher-practice-title">
        <h3 id="teacher-practice-title" className="text-base font-semibold">Teacher-created activities</h3>
        <p className="mb-3 mt-1 text-sm text-muted-foreground">Each activity uses the settings and instructions defined by your teacher.</p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <PracticeCatalogue disabled={starting || loggingOut} claimStart={claimStart} />
        </div>
      </section>
      {!loading && !error && options && <>
        <Dialog.Root open={practiceDetailsOpen} onOpenChange={next => { if (!pending.current) setPracticeDetailsOpen(next); }}>
          <Dialog.Portal><Dialog.Backdrop className="practice-details-backdrop fixed inset-0 z-40 bg-black/40" />
            <Dialog.Popup style={detailsOrigin} className="practice-details-motion fixed left-1/2 top-1/2 z-50 max-h-[90svh] w-[calc(100%_-_2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border bg-card p-5 shadow-xl sm:p-6">
              <div className="flex items-start justify-between gap-3"><div><Dialog.Title className="text-xl font-semibold">Practice details</Dialog.Title><Dialog.Description className="mt-1 text-sm text-muted-foreground">Review this activity before starting your conversation.</Dialog.Description></div><Dialog.Close disabled={starting} render={<Button size="icon" variant="ghost" />} aria-label="Close practice details"><X className="size-4" aria-hidden="true" /></Dialog.Close></div>
              <div className="mt-4 overflow-hidden rounded-xl border bg-background">
                <img src={getPracticeScene(topic).image} alt="" className="h-40 w-full object-cover" />
                <div className="p-4"><h3 className="font-semibold">{options.topics.find(item => item.code === topic)?.label}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{difficultyLabel(preferences.difficulty)} · CEFR {preferences.level} · {preferences.durationMinutes} minutes</p>
                  <h4 className="mt-4 text-sm font-semibold">Conversation activity</h4><p className="mt-1 text-sm leading-6 text-muted-foreground">Practice a conversation about {options.topics.find(item => item.code === topic)?.label?.toLowerCase()} at the selected task difficulty.</p>
                </div>
              </div>
              <Button className="mt-4 w-full" size="lg" disabled={starting || loggingOut || !canStart} onClick={startPractice}>Start practice</Button>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      </>}
    </section>
  </main>;
}
