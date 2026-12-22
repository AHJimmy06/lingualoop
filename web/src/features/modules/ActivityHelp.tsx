import { useEffect, useId, useRef, useState } from 'react';

export type ActivityHelpType = 'match-pictures-words' | 'build-sentence' | 'fill-blank' | 'read-choose' | 'listen-decide' | 'look-write';

const examples: Record<ActivityHelpType, { title: string; instruction: string; items: string[]; result: string }> = {
  'match-pictures-words': { title: 'Match pictures and words', instruction: 'Select a word chip, drag it to the matching picture, then check your answers.', items: ['cat', 'cat travels to the cat picture', 'dog', 'dog travels to the dog picture', 'Check answers'], result: 'Both matches are checked: green is correct; red needs another try.' },
  'build-sentence': { title: 'Build the sentence', instruction: 'Put the word tiles in the right order.', items: ['plays', 'She', 'outside'], result: 'She plays outside.' },
  'fill-blank': { title: 'Fill in the blank', instruction: 'Complete the sentence with the missing word.', items: ['The sun is ___ .', 'bright'], result: 'The sun is bright.' },
  'read-choose': { title: 'Read and choose', instruction: 'Read the passage, then select the best answer.', items: ['Mia has a red bike.', 'What color is her bike?', 'Red', 'Blue'], result: '✓ Red' },
  'listen-decide': { title: 'Listen and decide', instruction: 'Listen to the sentence and decide if it is true.', items: ['▶ “Birds can fly.”', 'True', 'False'], result: '✓ True' },
  'look-write': { title: 'Look and write', instruction: 'Study the picture and write what you see.', items: ['☀️', 'The sun'], result: 'The sun.' },
};

export function ActivityHelp({ type, label }: { type: ActivityHelpType; label: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [step, setStep] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const example = examples[type];
  const lastStep = example.items.length;

  useEffect(() => {
    if (!isOpen || !playing || step >= lastStep) return;
    const timer = window.setTimeout(() => setStep(current => current + 1), 1500);
    return () => window.clearTimeout(timer);
  }, [isOpen, playing, step, lastStep]);

  function replay() {
    setStep(0);
    setPlaying(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function open() {
    replay();
    setIsOpen(true);
    dialog.current?.showModal();
  }

  function close() {
    dialog.current?.close();
    trigger.current?.focus();
  }

  return <>
    <button ref={trigger} type="button" onClick={open} aria-label={`Help: ${label}`} title="Help" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" >
      <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="10" cy="10" r="7.5" /><path strokeLinecap="round" d="M8.2 7.5a1.9 1.9 0 1 1 3.1 1.5c-.9.7-1.3 1-1.3 2.1M10 14h.01" /></svg>
    </button>
    <dialog ref={dialog} aria-labelledby={titleId} onClose={() => { setIsOpen(false); trigger.current?.focus(); }} onClick={event => { if (event.target === dialog.current) close(); }} className="m-auto w-[min(92vw,28rem)] rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-xl backdrop:bg-slate-950/55">
      <section className="p-5 sm:p-6">
        <header className="mb-4 flex items-start justify-between gap-4">
          <div><h2 id={titleId} className="text-lg font-semibold">{example.title}</h2><p className="mt-1 text-sm text-muted-foreground">{example.instruction}</p></div>
          <button type="button" onClick={close} aria-label="Close help" className="rounded-md p-2 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" d="m5 5 10 10M15 5 5 15" /></svg></button>
        </header>
        <div className="min-h-36 rounded-xl border border-border bg-muted/40 p-4" aria-live="polite">
          <div className={`flex min-h-24 flex-col items-center justify-center gap-3 text-center ${type === 'match-pictures-words' ? 'match-demo' : ''}`} key={`${type}-${step}`}>
            {type === 'match-pictures-words' && <div className="match-board" aria-label="Word chips move onto matching pictures">
              <div className="match-target">🐈<span>{step >= 2 ? 'cat' : 'Cat picture'}</span></div>
              <div className="match-target">🐕<span>{step >= 4 ? 'dog' : 'Dog picture'}</span></div>
              {step === 0 && <span className="match-chip">cat</span>}
              {step === 1 && <span className="match-chip moving-cat">cat</span>}
              {step === 2 && <span className="match-chip">dog</span>}
              {step === 3 && <span className="match-chip moving-dog">dog</span>}
              {step >= 5 && <span className="match-check">✓ Check</span>}
            </div>}
            {step < lastStep
              ? type === 'match-pictures-words' ? <p className="activity-help-motion text-base font-medium">{example.items[step]}</p> : <p className="activity-help-motion text-base font-medium">{example.items[step]}</p>
              : <p className="activity-help-motion rounded-lg bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary">{example.result}</p>}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">Step {step + 1} of {lastStep + 1}</span>
          <div className="flex gap-2">
            <button type="button" className="min-h-9 rounded-md border px-2 hover:bg-accent" onClick={replay}>Replay example</button>
            <button type="button" className="min-h-9 rounded-md border px-2 enabled:hover:bg-accent disabled:opacity-50" disabled={step >= lastStep} onClick={() => { setPlaying(false); setStep(current => Math.min(lastStep, current + 1)); }}>Next step</button>
          </div>
        </div>
      </section>
      <style>{`.activity-help-motion { animation: activity-help-in 350ms cubic-bezier(0.16,1,0.3,1); } .match-board { position:relative; display:flex; width:100%; justify-content:space-around; align-items:center; min-height:6rem; } .match-target { display:flex; flex-direction:column; align-items:center; gap:.25rem; border:1px solid #94a3b8; border-radius:.75rem; padding:.5rem; font-size:1.5rem; } .match-target span { font-size:.7rem; } .match-chip { position:absolute; left:8%; top:5%; border-radius:.5rem; background:white; border:1px solid #64748b; padding:.2rem .55rem; font-size:.8rem; } .moving-cat { animation: travel-cat 1.2s ease-in-out forwards; } .moving-dog { animation: travel-dog 1.2s ease-in-out forwards; } @keyframes travel-cat { to { left:29%; top:48%; } } @keyframes travel-dog { to { left:69%; top:48%; } } .match-check { border-radius:.5rem; background:#16a34a; color:white; padding:.2rem .5rem; font-size:.75rem } @keyframes activity-help-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } } @media (prefers-reduced-motion: reduce) { .activity-help-motion,.moving-cat,.moving-dog { animation: none; } .moving-cat { left:29%;top:48%; } .moving-dog { left:69%;top:48%; } }`}</style>
    </dialog>
  </>;
}
