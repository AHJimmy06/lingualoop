import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { authSession } from '../../auth-session';
import { ConversationOpening } from './ConversationOpening';
import { Button } from '../../components/ui/button';
import { armFirstSpeakIntent } from './first-speak-intent';
import {
  isRecord, LanguagePracticeClient, LANGUAGE_PRACTICE_DIFFICULTIES, LANGUAGE_PRACTICE_DURATIONS,
  LANGUAGE_PRACTICE_LEVELS, LANGUAGE_PRACTICE_TOPICS,
} from './language-practice-client';
import { getPracticeScene } from './PracticeScene';

function readSetup(state: unknown) {
  if (!isRecord(state)) return null;
  const level = LANGUAGE_PRACTICE_LEVELS.find(value => value === state.level);
  const durationMinutes = LANGUAGE_PRACTICE_DURATIONS.find(value => value === state.durationMinutes);
  const topic = LANGUAGE_PRACTICE_TOPICS.find(value => value === state.topic);
  const difficulty = LANGUAGE_PRACTICE_DIFFICULTIES.find(value => value === state.difficulty);
  return level && durationMinutes && topic && difficulty ? { level, durationMinutes, topic, difficulty } : null;
}

export function ConversationReadyView() {
  const setup = readSetup(useLocation().state);
  const navigate = useNavigate();
  const client = useMemo(() => new LanguagePracticeClient(authSession), []);
  const attempt = useRef<{ active: boolean } | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { if (attempt.current) attempt.current.active = false; }, []);

  async function speak() {
    if (!setup || attempt.current) return;
    const request = { active: true };
    attempt.current = request;
    setStarting(true);
    setError('');
    try {
      // Only this explicit action creates the session and starts the server deadline.
      const created = await client.createSession(setup);
      if (!request.active) return;
      const firstSpeakIntent = armFirstSpeakIntent(created.id);
      navigate(`/language-practice/sessions/${created.id}`, { replace: true, state: { firstSpeakIntent } });
    } catch {
      if (request.active) setError('Practice could not be started. No session was confirmed; please try again.');
    } finally {
      if (request.active) { attempt.current = null; setStarting(false); }
    }
  }

  return <main className="authenticated-page [overflow-wrap:anywhere]" aria-labelledby="conversation-ready-title">
    <h1 id="conversation-ready-title" className="mb-4 text-3xl font-semibold">Ready to speak?</h1>
    {setup ? <section className="grid max-w-2xl gap-4 rounded-xl border bg-card p-5">
      <img className="aspect-video w-full rounded-lg object-cover" src={getPracticeScene(setup.topic).image} alt="" />
      <p>{setup.level} · {setup.durationMinutes} minutes</p>
      <ConversationOpening />
      <p className="text-sm text-muted-foreground">Your timer starts when you choose Start speaking. If prompted, allow access to your microphone.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="button" className="w-fit" disabled={starting} onClick={() => void speak()}>{starting ? 'Starting conversation…' : 'Start speaking'}</Button>
    </section> : <p role="status">Choose a conversation topic to get started.</p>}
    <nav className="mt-5"><Link className="underline" to="/language-practice">Back to practice setup</Link></nav>
  </main>;
}
