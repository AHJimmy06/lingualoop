import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { X } from 'lucide-react';
import { activityLabels, ModuleActivityVisual, type LearnerModuleActivity } from './ModuleActivityView';
import './draft-activity-editor.css';

type EditableContent = Partial<Record<'sentence' | 'passage' | 'readAloud' | 'statement', string>>;
export type DraftActivityUpdate = { activityId: string; prompt: string; answers?: string[]; correctIndex?: number; imageDataUrl?: string; imageTarget?: string; content?: EditableContent };
type EditableActivity = LearnerModuleActivity & { answers?: string[]; correctIndex?: number };

function editableContent(activity: EditableActivity): EditableContent {
  if (activity.type === 'fill-blank') return { sentence: activity.sentence };
  if (activity.type === 'read-choose') return { passage: activity.passage };
  if (activity.type === 'listen-decide') return { readAloud: activity.readAloud, statement: activity.statement };
  return {};
}

function imageData(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d'); if (!context) { URL.revokeObjectURL(url); reject(new Error('Invalid image')); return; }
      context.drawImage(image, 0, 0, canvas.width, canvas.height); URL.revokeObjectURL(url);
      let quality = 0.72; let result = canvas.toDataURL('image/jpeg', quality);
      while (result.length > 55_000 && quality > 0.28) { quality -= 0.1; result = canvas.toDataURL('image/jpeg', quality); }
      if (result.length > 80_000) reject(new Error('Image is too large')); else resolve(result);
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Invalid image')); }; image.src = url;
  });
}

export function DraftActivityEditor({ activity, disabled, onSave, onDirtyChange }: { activity: EditableActivity; disabled: boolean; onSave: (update: DraftActivityUpdate) => Promise<void>; onDirtyChange?: (dirty: boolean) => void }) {
  const promptId = useId(); const uploadId = useId();
  const [prompt, setPrompt] = useState(activity.prompt);
  const [answers, setAnswers] = useState((activity.answers ?? []).join('\n'));
  const [correctIndex, setCorrectIndex] = useState(activity.correctIndex ?? -1);
  const [content, setContent] = useState(() => editableContent(activity));
  const [baseline, setBaseline] = useState(() => ({ prompt: activity.prompt, answers: (activity.answers ?? []).join('\n'), correctIndex: activity.correctIndex ?? -1, content: editableContent(activity) }));
  const [image, setImage] = useState(''); const [target, setTarget] = useState('activity');
  const [readingImage, setReadingImage] = useState(false);
  const [saving, setSaving] = useState(false); const [saved, setSaved] = useState(false); const [visualRevision, setVisualRevision] = useState(0); const [error, setError] = useState('');
  const imageRequest = useRef(0);
  const saveInFlight = useRef(false);
  const draggedWord = useRef<number | undefined>(undefined);
  const rows = answers.split('\n');
  const answerLines = rows.map(value => value.trim()).filter(Boolean);
  const matching = activity.type === 'match-pictures-words';
  const matchingWordsValid = activity.type !== 'match-pictures-words' ||
    (rows.length === activity.pictures.length && rows.every(word => word.trim()));
  const choiceIsValid = activity.type !== 'read-choose' || (correctIndex >= 0 && correctIndex < answerLines.length);
  const readOrBuild = activity.type === 'read-choose' || activity.type === 'build-sentence';
  const answerIsValid = answerLines.length >= (readOrBuild ? 2 : 1) && answerLines.length === rows.length && choiceIsValid && matchingWordsValid;
  const contentChanges = Object.fromEntries(Object.entries(content).filter(([key, value]) => value !== baseline.content[key as keyof EditableContent])) as EditableContent;
  const placeholders = content.sentence?.match(/_{3,}/g);
  const contentIsValid = Object.values(content).every(value => value.trim()) &&
    (activity.type !== 'fill-blank' || (placeholders?.length === 1 && placeholders[0] === '___'));
  const locked = disabled || saving;
  const dirty = prompt !== baseline.prompt || answers !== baseline.answers || correctIndex !== baseline.correctIndex || Object.keys(contentChanges).length > 0 || Boolean(image) || readingImage;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => { imageRequest.current++; }, []);
  function changeRows(next: string[]) { setAnswers(next.join('\n')); setSaved(false); }
  function changeAnswer(index: number, value: string) { changeRows(rows.map((item, i) => i === index ? value : item)); }
  function moveWord(from: number, to: number) {
    if (locked || from === to || to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [word] = next.splice(from, 1);
    next.splice(to, 0, word);
    changeRows(next);
  }
  function removeAnswer(index: number) {
    changeRows(rows.filter((_, i) => i !== index));
    if (activity.type === 'read-choose') setCorrectIndex(index === correctIndex ? -1 : index < correctIndex ? correctIndex - 1 : correctIndex);
  }
  function contentField(key: keyof EditableContent, label: string) {
    const id = `${promptId}-${key}`;
    return <label className="draft-editor__inline-field" htmlFor={id}>{label}<textarea id={id} rows={key === 'passage' ? 4 : 2}
      value={content[key] ?? ''} disabled={locked} onChange={event => {
        const value = event.currentTarget.value;
        setContent(previous => ({ ...previous, [key]: value })); setSaved(false);
      }} /></label>;
  }
  async function chooseImage(event: ChangeEvent<HTMLInputElement>, imageTarget = 'activity') {
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) { setError('Choose an image no larger than 5 MB.'); return; }
    const request = ++imageRequest.current;
    setReadingImage(true);
    setError('');
    setSaved(false);
    try {
      const replacement = await imageData(file);
      if (request === imageRequest.current) { setImage(replacement); setTarget(imageTarget); }
    } catch {
      if (request === imageRequest.current) setError('Could not read that image. Choose another file.');
    } finally {
      if (request === imageRequest.current) setReadingImage(false);
    }
  }
  function discard() {
    imageRequest.current++;
    setReadingImage(false);
    setPrompt(baseline.prompt); setAnswers(baseline.answers); setCorrectIndex(baseline.correctIndex); setContent(baseline.content);
    setImage(''); setTarget('activity'); setError(''); setSaved(false);
  }
  async function save() {
    if (!prompt.trim() || !answerIsValid || !contentIsValid || readingImage || saveInFlight.current || disabled) return;
    saveInFlight.current = true;
    setSaving(true); setError(''); setSaved(false);
    try {
      await onSave({ activityId: activity.id, prompt: prompt.trim(), answers: answerLines, ...(activity.type === 'read-choose' ? { correctIndex } : {}),
        ...(Object.keys(contentChanges).length ? { content: contentChanges } : {}), ...(image ? { imageDataUrl: image, imageTarget: target } : {}) });
      const nextBaseline = { prompt: prompt.trim(), answers: answerLines.join('\n'), correctIndex, content };
      setBaseline(nextBaseline); setPrompt(nextBaseline.prompt); setAnswers(nextBaseline.answers);
      if (image) setVisualRevision(value => value + 1);
      setImage(''); setSaved(true);
    } catch { setError('Could not save this activity. Your edits are still here; try again.'); }
    finally { saveInFlight.current = false; setSaving(false); }
  }
  const matchingBoard = activity.type === 'match-pictures-words' ? <div className="draft-editor__matching-preview" aria-label="Learner matching preview">{activity.pictures.map((picture, index) => {
    const pictureTarget = `picture-${index + 1}`;
    const replacement = image && target === pictureTarget;
    return <article className="draft-editor__matching-card" key={picture.id}>
      {replacement ? <img className="sm-visual" src={image} alt={`Replacement for picture ${index + 1}`} /> : <ModuleActivityVisual key={visualRevision} visual={picture.visual} />}
      <label htmlFor={`${promptId}-word-${index}`}>Correct word for picture {index + 1}</label>
      <input id={`${promptId}-word-${index}`} value={rows[index] ?? ''} disabled={locked} onChange={event => {
        const value = event.currentTarget.value;
        changeRows(activity.pictures.map((_, i) => i === index ? value : rows[i] ?? ''));
      }} />
      <input id={`${uploadId}-${index}`} className="peer sr-only" type="file" accept="image/*" disabled={disabled || saving} onChange={event => void chooseImage(event, pictureTarget)} />
      <label className="cursor-pointer rounded-md border border-border px-2 py-1 text-center peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-ring" htmlFor={`${uploadId}-${index}`}>Replace picture {index + 1}</label>
    </article>;
  })}</div> : null;
  const tokens = activity.type === 'build-sentence';
  const options = activity.type === 'read-choose';
  const editsRows = tokens || options || activity.type === 'fill-blank' || activity.type === 'look-write' || activity.type === 'reveal-card';
  const rowName = tokens ? 'Word' : options ? 'Choice' : activity.type === 'reveal-card' ? 'Model answer' : 'Accepted answer';
  const minimumRows = readOrBuild ? 2 : 1;
  const answerBoard = editsRows && <div className="draft-editor__answer-board">
    <h5>{tokens ? 'Correct sentence order' : options ? 'Answer choices' : activity.type === 'reveal-card' ? 'Model answer' : 'Accepted answers'}</h5>
    {tokens && <p className="draft-editor__hint">Edit the tiles in place. Drag a tile, or use Alt and the arrow keys, to change its position.</p>}
    {options && <p className="draft-editor__hint">Edit each choice and select the correct one.</p>}
    <div className={tokens ? 'draft-editor__tiles' : 'draft-editor__choices'}>
      {rows.map((item, index) => {
        const id = `${promptId}-answer-${index}`;
        const label = `${rowName} ${index + 1}`;
        return <div className={`draft-editor__answer-row${options && correctIndex === index ? ' is-correct' : ''}`} key={index}
          draggable={tokens && !locked} onDragStart={tokens ? event => {
            draggedWord.current = index;
            event.dataTransfer.setData('text/plain', item);
          } : undefined} onDragEnd={tokens ? () => { draggedWord.current = undefined; } : undefined}
          onDragOver={tokens ? event => { if (draggedWord.current !== undefined) event.preventDefault(); } : undefined}
          onDrop={tokens ? event => {
            if (draggedWord.current === undefined) return;
            event.preventDefault(); moveWord(draggedWord.current, index); draggedWord.current = undefined;
          } : undefined}>
          {options && <input className="draft-editor__choice-radio" type="radio" name={`${promptId}-correct`} aria-label={`Mark choice ${index + 1} correct`}
            checked={correctIndex === index} disabled={locked} onChange={() => { setCorrectIndex(index); setSaved(false); }} />}
          <label className="sr-only" htmlFor={id}>{label}</label>
          <input id={id} type="text" value={item} disabled={locked} placeholder={label} size={tokens ? Math.min(18, Math.max(item.length, 4)) : undefined}
            onChange={event => changeAnswer(index, event.currentTarget.value)} onKeyDown={tokens ? event => {
              if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
              event.preventDefault(); moveWord(index, index + (event.key === 'ArrowLeft' ? -1 : 1));
            } : undefined} />
          <button type="button" className="draft-editor__icon-button" aria-label={`Remove ${label.toLowerCase()}`} disabled={locked || rows.length <= minimumRows} onClick={() => removeAnswer(index)}><X size={16} aria-hidden="true" /></button>
        </div>;
      })}
    </div>
    {activity.type !== 'reveal-card' && <button type="button" className="draft-editor__tool" disabled={locked || rows.length >= 32}
      onClick={() => changeRows([...rows, ''])}>Add {rowName.toLowerCase()}</button>}
  </div>;
  return <section className="draft-editor" aria-labelledby={`${promptId}-title`}>
    <header className="draft-editor__heading"><div><h3 id={`${promptId}-title`}>Edit activity</h3><p>Saving updates the private draft; it does not publish.</p></div>{dirty && <span className="draft-editor__status">Unsaved changes</span>}</header>
    <section className="draft-editor__preview" aria-labelledby={`${promptId}-preview`}>
      <div><h4 id={`${promptId}-preview`}>{activityLabels[activity.type]}</h4><p className="draft-editor__hint">Edit the activity in its learner layout. Correct answers are marked for your review.</p></div>
      <label className="draft-editor__inline-field" htmlFor={promptId}>Activity prompt<textarea id={promptId} className="draft-editor__preview-prompt" rows={2} value={prompt} disabled={locked} onChange={event => { setPrompt(event.currentTarget.value); setSaved(false); }} /></label>
      {!matching && <div className="draft-editor__hero-visual">
        {image ? <img className="sm-visual" src={image} alt="Selected replacement activity image" /> : <ModuleActivityVisual key={visualRevision} visual={activity.visual} />}
        <input id={uploadId} className="peer sr-only" type="file" accept="image/*" disabled={locked} onChange={event => void chooseImage(event)} />
        <label className="draft-editor__tool draft-editor__file-trigger" htmlFor={uploadId}>Choose replacement image</label>
      </div>}
      {matchingBoard}
      {activity.type === 'fill-blank' && <>{contentField('sentence', 'Sentence with a blank')}<p className="draft-editor__hint">Use ___ once for the blank.</p></>}
      {activity.type === 'read-choose' && contentField('passage', 'Reading passage')}
      {activity.type === 'listen-decide' && <>
        {contentField('readAloud', 'Audio transcript')}
        {contentField('statement', 'Statement learners evaluate')}
        <div className="draft-editor__answer-board">
          <h5>Correct decision</h5>
          <div className="draft-editor__tiles" role="group" aria-label="Correct decision">
            {['true', 'false'].map(value => <button type="button" className="draft-editor__tool" key={value} disabled={locked}
              aria-pressed={rows[0]?.toLowerCase() === value} onClick={() => changeRows([value])}>{value === 'true' ? 'True' : 'False'}</button>)}
          </div>
        </div>
      </>}
      {answerBoard}
    </section>
    <footer className="draft-editor__actions"><div aria-live="polite">{saving ? <p role="status">Saving activity…</p> : readingImage ? <p role="status">Preparing image preview…</p> : saved ? <p role="status">Saved privately.</p> : !matchingWordsValid ? <p>Enter a word for each picture.</p> : !dirty && !error ? <p>Nothing to save yet.</p> : null}{error && <p role="alert">{error}</p>}</div><div><button type="button" className="draft-editor__discard" disabled={locked || !dirty} onClick={discard}>Discard changes</button><button type="button" className="draft-editor__save" disabled={locked || readingImage || !prompt.trim() || !answerIsValid || !contentIsValid || !dirty} onClick={() => void save()}>{saving ? 'Saving…' : 'Save activity'}</button></div></footer>
  </section>;
}
