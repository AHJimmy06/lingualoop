import { createContext, useContext, useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Lightbulb } from 'lucide-react';

export interface LearnerModuleVisual { url: string; alt: string }
export interface LearnerActivityProgress {
  attempts: number;
  firstScore: number | null;
  bestScore: number | null;
  completed: boolean;
}

interface ActivityFields {
  'match-pictures-words': { pictures: { id: string; visual?: LearnerModuleVisual }[]; words: string[] };
  'build-sentence': { tokens: { id: string; text: string }[] };
  'fill-blank': { sentence: string };
  'read-choose': { passage: string; options: string[] };
  'listen-decide': { readAloud: string; statement: string };
  'reveal-card': Record<never, never>;
  'look-write': { keywords: string[] };
}

export type LearnerModuleActivityType = keyof ActivityFields;
export type LearnerModuleActivity = {
  [T in LearnerModuleActivityType]: {
    id: string;
    type: T;
    prompt: string;
    visual?: LearnerModuleVisual;
    progress?: LearnerActivityProgress;
  } & ActivityFields[T];
}[LearnerModuleActivityType];

export type LearnerModuleAnswer = { matches: Record<string, string> } | { order: string[] } | { text: string }
  | { selected: number } | { value: boolean } | { reveal: true };
export interface LearnerModuleAttemptResult { score: number | null; feedback: string; revealedAnswer?: string; matchResults?: Record<string, boolean> }
export interface LearnerModuleHint { answer: string; matchingWords?: Record<string, string>; orderedTokenIds?: string[] }
export interface ModuleActivityViewProps {
  activity: LearnerModuleActivity;
  onAttempt: (answer: LearnerModuleAnswer) => Promise<LearnerModuleAttemptResult>;
  onHint: () => Promise<LearnerModuleHint>;
  onListen: (text: string) => Promise<Blob[]>;
}

export const activityLabels: Record<LearnerModuleActivityType, string> = {
  'match-pictures-words': 'Match pictures and words',
  'build-sentence': 'Build the sentence',
  'fill-blank': 'Fill the blank',
  'read-choose': 'Read and choose',
  'listen-decide': 'Listen and decide',
  'reveal-card': 'Reveal the card',
  'look-write': 'Look and write',
};

export const ModuleVisualLoader = createContext<((path: string) => Promise<Blob>) | null>(null);

export function ModuleActivityVisual({ visual }: { visual?: LearnerModuleVisual }) {
  const load = useContext(ModuleVisualLoader);
  const [failedUrl, setFailedUrl] = useState<string>();
  const [loaded, setLoaded] = useState<{ path: string; url: string }>();
  const path = visual?.url;
  useEffect(() => {
    if (!path || !load) return;
    let active = true;
    let objectUrl: string | undefined;
    setLoaded(undefined);
    setFailedUrl(undefined);
    void load(path).then(blob => {
      if (active) {
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ path, url: objectUrl });
      }
    }).catch(() => { if (active) setFailedUrl(path); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, load]);
  const src = !load ? path : loaded?.path === path ? loaded?.url : undefined;
  if (visual && src && failedUrl !== path) return <img className="sm-visual" src={src} alt={visual.alt} onError={() => setFailedUrl(path)} />;
  if (load && path && failedUrl !== path) return <div className="sm-visual sm-no-visual" role="status">Loading image…</div>;
  return <div className="sm-visual sm-no-visual">{visual?.alt ? `Image unavailable: ${visual.alt}` : 'No image available'}</div>;
}

const wordDrag = 'application/x-lingualoop-module-word';
const tokenDrag = 'application/x-lingualoop-module-token';
function drop(event: DragEvent, mime: string) {
  event.preventDefault();
  event.stopPropagation();
  return event.dataTransfer.getData(mime);
}
function allowDrop(event: DragEvent, mime: string) {
  if (event.dataTransfer.types.includes(mime)) event.preventDefault();
}

export function ModuleActivityView({ activity, onAttempt, onHint, onListen }: ModuleActivityViewProps) {
  const inputId = useId();
  const hintId = useId();
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<number>();
  const [value, setValue] = useState<boolean>();
  const [matches, setMatches] = useState<Map<string, string>>(() => new Map());
  const [word, setWord] = useState<string>();
  const originalOrder = useRef(activity.type === 'build-sentence' ? activity.tokens.map(item => item.id) : []);
  const [order, setOrder] = useState(() => [...originalOrder.current]);
  const [token, setToken] = useState<string>();
  const [result, setResult] = useState<LearnerModuleAttemptResult>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [audioStatus, setAudioStatus] = useState('');
  const [playing, setPlaying] = useState(false);
  const [hint, setHint] = useState<LearnerModuleHint>();
  const [hintOpen, setHintOpen] = useState(false);
  const [hintLoading, setHintLoading] = useState(false);
  const [hintError, setHintError] = useState(false);
  const audioRef = useRef<HTMLAudioElement | undefined>(undefined);
  const audioUrl = useRef<string | undefined>(undefined);
  const audioRequest = useRef(0);
  const pending = useRef(false);
  const hintRequest = useRef(0);
  const hintPending = useRef(false);
  const matching = activity.type === 'match-pictures-words';
  const building = activity.type === 'build-sentence';
  const interactiveHint = matching || building;
  // Revealing the solution ends this attempt, even if the solution is hidden again.
  const solutionLocked = interactiveHint && (hint !== undefined || hintLoading);
  useEffect(() => () => {
    audioRequest.current += 1;
    hintRequest.current += 1;
    audioRef.current?.pause();
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
  }, []);

  function toggleAudio() {
    if (activity.type !== 'listen-decide') return;
    if (playing) {
      audioRequest.current += 1;
      audioRef.current?.pause();
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
      audioRef.current = undefined;
      audioUrl.current = undefined;
      setPlaying(false);
      setAudioStatus('Audio stopped.');
      return;
    }
    const request = ++audioRequest.current;
    setPlaying(true);
    setAudioStatus('Preparing audio…');
    void onListen(activity.readAloud).then(blob => {
      if (audioRequest.current !== request) return;
      let part = 0;
      const playPart = () => {
        if (audioRequest.current !== request) return;
        if (part >= blob.length) {
          audioRef.current = undefined;
          setPlaying(false); setAudioStatus('Audio finished.');
          return;
        }
        const url = URL.createObjectURL(blob[part++]);
        audioUrl.current = url;
        const player = new Audio(url);
        audioRef.current = player;
        const release = () => {
          if (audioUrl.current === url) { URL.revokeObjectURL(url); audioUrl.current = undefined; }
        };
        player.onended = () => { release(); playPart(); };
        player.onerror = () => {
          release(); audioRef.current = undefined;
          if (audioRequest.current === request) { setPlaying(false); setAudioStatus('Audio is unavailable. Use the transcript below.'); }
        };
        void player.play().catch(() => {
          release(); audioRef.current = undefined;
          if (audioRequest.current === request) { setPlaying(false); setAudioStatus('Audio is unavailable. Use the transcript below.'); }
        });
      };
      setAudioStatus('Playing audio…');
      playPart();
    }).catch(() => {
      if (audioRequest.current !== request) return;
      if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
      audioUrl.current = undefined; audioRef.current = undefined;
      setPlaying(false); setAudioStatus('Audio is unavailable. Use the transcript below.');
    });
  }

  async function toggleHint() {
    if (hintOpen) { setHintOpen(false); return; }
    if (hint) { setHintOpen(true); return; }
    if (hintPending.current || pending.current) return;
    const request = ++hintRequest.current;
    hintPending.current = true;
    setHintLoading(true);
    setHintError(false);
    try {
      const solution = await onHint();
      if (hintRequest.current !== request) return;
      if (activity.type === 'match-pictures-words' && activity.pictures.some(picture =>
        !solution.matchingWords || !Object.hasOwn(solution.matchingWords, picture.id) || !solution.matchingWords[picture.id].trim())) {
        throw new Error('Incomplete matching hint.');
      }
      if (activity.type === 'build-sentence') {
        const ids = solution.orderedTokenIds;
        const knownIds = new Set(activity.tokens.map(item => item.id));
        if (!ids || ids.length !== knownIds.size || new Set(ids).size !== knownIds.size || ids.some(id => !knownIds.has(id))) {
          throw new Error('Incomplete sentence hint.');
        }
      }
      setHint(solution);
      setHintOpen(true);
    } catch {
      if (hintRequest.current === request) setHintError(true);
    } finally {
      if (hintRequest.current === request) {
        hintPending.current = false;
        setHintLoading(false);
      }
    }
  }

  function placeWord(pictureId: string, nextWord: string) {
    if (activity.type !== 'match-pictures-words' || solutionLocked || hintPending.current || !activity.words.includes(nextWord)) return;
    setMatches(previous => {
      const placed = new Map(previous);
      for (const [id, placedWord] of previous) if (placedWord === nextWord) placed.delete(id);
      placed.set(pictureId, nextWord);
      return placed;
    });
    setResult(undefined);
    setWord(undefined);
  }

  function moveToken(id: string, target: number) {
    if (activity.type !== 'build-sentence' || solutionLocked || hintPending.current || pending.current || result || !activity.tokens.some(item => item.id === id)) return;
    setOrder(previous => {
      const next = previous.filter(placed => placed !== id);
      next.splice(Math.max(0, Math.min(target, next.length)), 0, id);
      return next;
    });
    setToken(id);
  }

  function reset() {
    hintRequest.current++;
    hintPending.current = false;
    setHint(undefined); setHintOpen(false); setHintLoading(false); setHintError(false);
    setText(''); setSelected(undefined); setValue(undefined);
    setMatches(new Map()); setWord(undefined); setOrder([...originalOrder.current]); setToken(undefined);
    setResult(undefined); setError(false);
  }

  let answer: LearnerModuleAnswer | undefined;
  switch (activity.type) {
    case 'match-pictures-words':
      if (activity.pictures.length && activity.pictures.every(picture => matches.has(picture.id))) answer = { matches: Object.fromEntries(matches) };
      break;
    case 'build-sentence':
      if (order.length && order.length === activity.tokens.length) answer = { order };
      break;
    case 'fill-blank':
    case 'look-write':
      if (text.trim()) answer = { text: text.trim() };
      break;
    case 'read-choose':
      if (selected !== undefined) answer = { selected };
      break;
    case 'listen-decide':
      if (value !== undefined) answer = { value };
      break;
    case 'reveal-card': answer = { reveal: true }; break;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!answer || pending.current || result || solutionLocked || (interactiveHint && hintPending.current)) return;
    pending.current = true;
    setSaving(true);
    setError(false);
    try { setResult(await onAttempt(answer)); }
    catch { setError(true); }
    finally { pending.current = false; setSaving(false); }
  }

  const locked = saving || result !== undefined;
  const tokenIndex = token === undefined ? -1 : order.indexOf(token);
  const reveal = activity.type === 'reveal-card';
  const visibleAnswer = hintOpen ? hint?.answer : undefined;
  const displayedOrder = building && hintOpen && hint?.orderedTokenIds ? hint.orderedTokenIds : order;
  const hintHeading = activity.type === 'look-write' ? 'Model answer'
    : activity.type === 'read-choose' ? 'Correct choice' : activity.type === 'listen-decide' ? 'Correct decision' : 'Correct answer';

  return <article className="sm-activity" aria-label={activityLabels[activity.type]}>
    <header><p className="sm-eyebrow">{activityLabels[activity.type]}</p><h2>{activity.prompt}</h2></header>
    {activity.type !== 'match-pictures-words' && <ModuleActivityVisual visual={activity.visual} />}
    {activity.type === 'listen-decide' && <div className="sm-panel sm-answer-stack">
      <button type="button" onClick={toggleAudio}>{playing ? 'Stop audio' : 'Play audio'}</button>
          <p>Audio is generated for the English sentence. If it is unavailable, use the transcript.</p>
      <p role="status">{audioStatus}</p>
      <details><summary>Transcript</summary><p>{activity.readAloud}</p></details>
    </div>}
    <form onSubmit={submit} aria-busy={saving}>
      <fieldset disabled={saving || solutionLocked || (result !== undefined && !matching)} className="sm-answer-stack" aria-label="Answer controls">
        {activity.type === 'match-pictures-words' && <>
          <p>{hint && matching ? 'Reset your answer to try the activity again.' : 'Choose a word, then choose its picture. You can also drag words onto pictures.'}</p>
          <div className="sm-pictures" id={hintId}>
            {activity.pictures.map((picture, index) => {
              const placed = matches.get(picture.id);
              const matchResult = result?.matchResults?.[picture.id];
              const correctWord = hintOpen ? hint?.matchingWords?.[picture.id] : undefined;
              return <button className={`sm-picture${matchResult === undefined ? '' : matchResult ? ' sm-match-correct' : ' sm-match-incorrect'}`} key={picture.id} type="button"
                aria-label={`Picture ${index + 1}: ${picture.visual?.alt ?? 'Image unavailable'}. ${placed ?? 'No word placed'}${matchResult === undefined ? '' : matchResult ? '. Correct match' : '. Incorrect match'}${correctWord ? `. Correct word: ${correctWord}` : ''}`}
                onClick={() => { if (word !== undefined) placeWord(picture.id, word); else if (placed) setWord(placed); }}
                onDragOver={event => allowDrop(event, wordDrag)}
                onDrop={event => { const value = drop(event, wordDrag); if (!saving && value) placeWord(picture.id, value); }}>
                <ModuleActivityVisual visual={picture.visual} />
                <span className="sm-drop-slot">{placed ?? 'Drop word here'}</span>
                {correctWord && <span className="sm-correct-word">Correct word: <strong>{correctWord}</strong></span>}
              </button>;
            })}
          </div>
          <div className="sm-chips" role="group" aria-label="Word bank">
            {activity.words.map((item, index) => ![...matches.values()].includes(item) && <button key={index} type="button" className="sm-drag" draggable={!saving && !solutionLocked}
              aria-label={`Choose ${item}`} aria-pressed={word === item} onClick={() => setWord(word === item ? undefined : item)}
              onDragStart={event => event.dataTransfer.setData(wordDrag, item)}>{item}</button>)}
          </div>
        </>}
        {activity.type === 'build-sentence' && <>
          <p>{hint ? 'Reset your answer to try the activity again.' : 'Drag words to reorder them, or select a word and then its new position.'}</p>
          <div id={hintId} className={`sm-sentence sm-chips${hintOpen ? ' sm-sentence-solution' : ''}`} role="group" aria-label="Your sentence">
            {displayedOrder.map((id, index) => {
              const item = activity.tokens.find(item => item.id === id);
              return <button key={id} type="button" className="sm-drag" draggable={!locked && !solutionLocked}
                aria-label={`Select ${item?.text} (position ${index + 1})`} aria-pressed={!solutionLocked && token === id}
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                onClick={() => token !== undefined && token !== id ? moveToken(token, index) : setToken(token === id ? undefined : id)}
                onKeyDown={event => {
                  if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                  event.preventDefault();
                  moveToken(id, index + (event.key === 'ArrowLeft' ? -1 : 1));
                }}
                onDragStart={event => event.dataTransfer.setData(tokenDrag, id)}
                onDragOver={event => allowDrop(event, tokenDrag)} onDrop={event => {
                  const dragged = drop(event, tokenDrag); if (!locked && dragged) moveToken(dragged, index);
                }}>{item?.text}</button>;
            })}
          </div>
        </>}
        {(activity.type === 'fill-blank' || activity.type === 'look-write') && <>
          {activity.type === 'fill-blank' && <p className="sm-panel">{visibleAnswer && activity.sentence.includes('___')
            ? <>{activity.sentence.slice(0, activity.sentence.indexOf('___'))}<mark className="sm-hint-mark">{visibleAnswer}</mark>{activity.sentence.slice(activity.sentence.indexOf('___') + 3)}</>
            : activity.sentence}</p>}
          {activity.type === 'look-write' && activity.keywords?.length > 0 && <p className="sm-panel">Keywords: {activity.keywords.join(', ')}</p>}
          <label htmlFor={inputId}>Your answer</label>
          {activity.type === 'fill-blank'
            ? <input id={inputId} value={text} onChange={event => setText(event.target.value)} />
            : <textarea id={inputId} rows={3} value={text} onChange={event => setText(event.target.value)} />}
        </>}
        {activity.type === 'read-choose' && <>
          <p className="sm-panel sm-passage">{activity.passage}</p>
          <div className="sm-answer-stack" role="group" aria-label="Answer choices">
            {activity.options.map((option, index) => <button key={index} className={`sm-option${visibleAnswer === option ? ' sm-hint-option' : ''}`} type="button"
              aria-pressed={selected === index} onClick={() => setSelected(index)}>{option}</button>)}
          </div>
        </>}
        {activity.type === 'listen-decide' && <>
          <p className="sm-panel">{activity.statement}</p>
          <div className="sm-chips" role="group" aria-label="True or false">
            {[true, false].map(option => <button key={String(option)} className={visibleAnswer === String(option) ? 'sm-hint-option' : undefined} type="button"
              aria-pressed={value === option} onClick={() => setValue(option)}>{option ? 'True' : 'False'}</button>)}
          </div>
        </>}
      </fieldset>
      {error && <p role="alert" className="sm-alert">Could not save the attempt. Try again.</p>}
      <div role="status" className={result ? 'sm-feedback' : undefined}>
        {result && <><p>{result.feedback}</p><p>{result.score === null ? 'Not graded' : `Score: ${result.score}`}</p>
          {reveal && result.revealedAnswer && <p><strong>{result.revealedAnswer}</strong></p>}</>}
      </div>
      <div className="sm-actions">
        <button className="sm-hint-toggle" type="button" disabled={hintLoading || saving} onClick={() => void toggleHint()} aria-controls={hintId} aria-expanded={hintOpen}
          aria-label={hintOpen ? 'Hide correct answer' : 'Show correct answer'}><Lightbulb aria-hidden="true" size={18} />{hintLoading ? 'Loading hint…' : hintOpen ? 'Hide hint' : 'Show hint'}</button>
        {!result && <button className="sm-primary" type="submit" disabled={!answer || saving || solutionLocked}>{saving ? 'Saving…' : reveal ? 'Reveal answer' : 'Check answer'}</button>}
        {!reveal && <button type="button" disabled={saving} onClick={reset}>{result && !interactiveHint ? 'Try again' : 'Reset answer'}</button>}
      </div>
      {hintError && <p className="sm-alert" role="alert">The answer hint is unavailable right now.</p>}
      {!interactiveHint && <div id={hintId}>{visibleAnswer && <div className="sm-panel sm-hint-answer" role="status">
        <p><strong>{hintHeading}:</strong>{` ${activity.type === 'listen-decide' ? visibleAnswer === 'true' ? 'True' : 'False' : visibleAnswer}`}</p>
      </div>}</div>}
      {matching && hintOpen && <p className="sr-only" role="status">Correct words are shown below their pictures.</p>}
      {building && hintOpen && <p className="sr-only" role="status">Correct order shown.</p>}
    </form>
  </article>;
}
