import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { authSession } from '../../auth-session';
import { ConversationOpening } from './ConversationOpening';
import { fallbackConversationQuestion } from './live-session-state';
import { Button } from '../../components/ui/button';
import { armFirstSpeakIntent } from './first-speak-intent';
import {
  isRecord, LanguagePracticeClient, LANGUAGE_PRACTICE_DIFFICULTIES, LANGUAGE_PRACTICE_DURATIONS,
  LANGUAGE_PRACTICE_LEVELS, LANGUAGE_PRACTICE_TOPICS,
} from './language-practice-client';
import { getPracticeScene } from './PracticeScene';
import { PracticeImage } from './PracticeImage';
import { parsePractice } from './practice-contract';

function readSetup(state: unknown) {
  if (!isRecord(state)) return null;
  const level = LANGUAGE_PRACTICE_LEVELS.find(value => value === state.level);
  const durationMinutes = LANGUAGE_PRACTICE_DURATIONS.find(value => value === state.durationMinutes);
  const topic = LANGUAGE_PRACTICE_TOPICS.find(value => value === state.topic);
  const difficulty = LANGUAGE_PRACTICE_DIFFICULTIES.find(value => value === state.difficulty);
  return level && durationMinutes && topic && difficulty ? { level, durationMinutes, topic, difficulty } : null;
}

export function ConversationReadyView() {
  const { state, key } = useLocation();
  const navigation = useNavigationType();
  const practice = useMemo(() => {
    if (!isRecord(state) || !Object.hasOwn(state, 'teacherPractice')) return null;
    try {
      const parsed = parsePractice(state.teacherPractice);
      return parsed.activity?.mode === 'single-response' ? null : parsed;
    } catch { return null; }
  }, [state]);
  const setup = readSetup(state);
  const context = practice?.setup ?? setup;
  const navigate = useNavigate();
  const client = useMemo(() => new LanguagePracticeClient(authSession), []);
  const attempt = useRef<{ active: boolean } | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { if (attempt.current) attempt.current.active = false; }, []);

  async function speak() {
    if ((!practice && !setup) || attempt.current) return;
    const request = { active: true };
    attempt.current = request;
    setStarting(true);
    setError('');
    try {
      // Only this explicit action creates the session and starts the server deadline.
      const created = practice ? await client.createCustomSession({ practiceId: practice.id }) : await client.createSession(setup!);
      if (!request.active) return;
      const firstSpeakIntent = created.activity?.mode === 'single-response' ? undefined : armFirstSpeakIntent(created.id);
      navigate(`/language-practice/sessions/${created.id}`, { replace: true, state: { firstSpeakIntent, fallbackOpening: !practice?.openingQuestion } });
    } catch {
      if (request.active) setError('Practice could not be started. No session was confirmed; please try again.');
    } finally {
      if (request.active) { attempt.current = null; setStarting(false); }
    }
  }

  return <main className="authenticated-page [overflow-wrap:anywhere]" aria-labelledby="conversation-ready-title">
    <h1 id="conversation-ready-title" className="mb-4 text-3xl font-semibold">{practice?.title ?? 'Conversation'}</h1>
    {context ? <section aria-labelledby="conversation-ready-title" className="grid max-w-5xl gap-4 rounded-xl border bg-card p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        {practice ? <PracticeImage practice={practice} className="aspect-video w-full rounded-lg object-cover" /> : <img className="aspect-video w-full rounded-lg object-cover" src={getPracticeScene(context.topic).image} alt="" />}
        <p className="mt-2">{context.level} · {context.durationMinutes} minutes</p>
        {practice && <ul className="mt-3 list-disc space-y-1 pl-4 text-sm" aria-label="Activity goals">{practice.parameters.map(goal => <li key={goal.id}>{goal.requirement}</li>)}</ul>}
      </div>
      <div className="grid min-w-0 content-start gap-3">
        <ol aria-label="Conversation history" className="grid min-h-24 content-start gap-5">
          <ConversationOpening key={key} question={practice?.openingQuestion ?? fallbackConversationQuestion} autoPlay={navigation !== 'POP'} disabled={starting} />
        </ol>
        <p className="text-sm text-muted-foreground">Your timer starts when you choose Start speaking. If prompted, allow access to your microphone.</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="button" className="w-fit" disabled={starting} onClick={() => void speak()}>{starting ? 'Starting conversation…' : 'Start speaking'}</Button>
      </div>
    </section> : <p role="status">Choose a conversation topic to get started.</p>}
    <nav className="mt-5"><Link className="underline" to="/language-practice">Back to practice setup</Link></nav>
  </main>;
}
