import type { ReactNode } from 'react';

type ParticipantState = 'idle' | 'speaking' | 'listening';
type SceneTopic = 'travel' | 'work' | 'studies' | 'everyday-conversation';

type PracticeSceneDetails = {
  topic: SceneTopic;
  label: string;
  image: string;
};

const scenes: Record<SceneTopic, PracticeSceneDetails> = {
  travel: { topic: 'travel', label: 'Travel conversation scene', image: '/images/scenes/travel-scene.webp' },
  work: { topic: 'work', label: 'Work conversation scene', image: '/images/scenes/work-scene.webp' },
  studies: { topic: 'studies', label: 'Study conversation scene', image: '/images/scenes/studies-scene.webp' },
  'everyday-conversation': {
    topic: 'everyday-conversation', label: 'Everyday conversation scene', image: '/images/scenes/everyday-conversation-scene.webp',
  },
};

export function getPracticeScene(topic: string): PracticeSceneDetails {
  return scenes[topic as SceneTopic] ?? scenes['everyday-conversation'];
}

function Participant({ name, figure, state }: { name: string; figure: 'learner' | 'partner'; state: ParticipantState }) {
  return (
    <div role="group" className={`relative flex min-w-0 flex-1 flex-col justify-end ${figure === 'partner' ? 'items-start' : 'items-end'}`} data-state={state} aria-label={`${name} — ${state}`}>
      <div className="flex h-9 w-24 shrink-0 items-end justify-center pb-1 sm:h-10 sm:w-32 lg:w-[clamp(8rem,19.2svh,16rem)]">
        {state === 'speaking' && <span aria-hidden="true" className="whitespace-nowrap rounded-2xl border border-primary/30 bg-background px-3 py-1 text-sm font-bold tracking-widest text-primary shadow-md practice-speaking-indicator sm:text-base"><i /><i /><i /></span>}
        {state === 'listening' && <span aria-hidden="true" className="practice-listening-indicator whitespace-nowrap rounded-full border border-sky-600/30 bg-background px-3 py-1 text-[11px] font-semibold text-sky-800 shadow-sm dark:text-sky-200 sm:text-xs">◖ Listening</span>}
      </div>
      <img
        className={`h-24 w-24 object-contain sm:h-32 sm:w-32 lg:h-[clamp(10rem,24svh,20rem)] lg:w-[clamp(8rem,19.2svh,16rem)] object-center practice-participant-figure motion-safe:transition-transform motion-reduce:transition-none ${state === 'speaking' ? '-translate-y-1' : ''}`}
        src={`/images/scenes/${figure}-figure.svg`}
        alt=""
        aria-hidden="true"
      />
      <span className="mt-1 max-w-full rounded-full bg-background/90 px-3 py-1 text-xs font-medium shadow-sm sm:text-sm">{name}</span>
      <span className="sr-only">{state}</span>
    </div>
  );
}

export function PracticeScene({
  topic,
  learnerState = 'idle',
  partnerState = 'idle',
}: {
  topic: string;
  learnerState?: ParticipantState;
  partnerState?: ParticipantState;
}) {
  const scene = getPracticeScene(topic);
  const status = (state: ParticipantState) => state === 'idle' ? 'quiet' : state;
  const children: ReactNode[] = [
    <Participant key="partner" name="Conversation partner" figure="partner" state={partnerState} />,
    <Participant key="learner" name="You" figure="learner" state={learnerState} />,
  ];
  return (
    <section className="relative isolate mb-8 overflow-hidden rounded-2xl" aria-label={scene.label}>
      <img className="absolute inset-0 -z-10 h-full w-full object-cover" src={scene.image} alt="" aria-hidden="true" />
      <div className="flex min-h-52 items-end justify-center gap-2 px-2 pt-2 pb-6 sm:min-h-64 sm:gap-4 sm:pb-8 lg:min-h-[clamp(20rem,45svh,36rem)]">
        {children}
      </div>
      <p className="sr-only" aria-live="polite">You are {status(learnerState)}; conversation partner is {status(partnerState)}.</p>
    </section>
  );
}
