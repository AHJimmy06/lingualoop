import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import { Volume2, ClipboardList, X, LogOut } from 'lucide-react';
import { Dialog } from '@base-ui/react/dialog';
import { authSession } from '../../auth-session';
import { Button } from '../../components/ui/button';
import { Bubble, BubbleContent } from '../../components/ui/bubble';
import { Message, MessageContent, MessageGroup, MessageHeader } from '../../components/ui/message';
import {
  LanguagePracticeClient,
  LanguagePracticeClientError,
  type LanguagePracticeTurnResponse,
  type SessionDetail,
  type TurnTranscriptProgress,
} from './language-practice-client';
import { anchorTimer, fallbackConversationQuestion, projectRemainingMs, type TimerAnchor } from './live-session-state';
import { LiveTurnController } from './react-live-turn';
import { onRecordingActivity, ResponseAudioPlayback, ResponseAudioUrls } from './react-live-audio';
import { PracticeRecorder } from './PracticeRecorder';
import { SessionPracticeImage } from './SessionPracticeImage';
import { difficultyLabel } from './practice-preferences';

const topicLabels: Record<string, string> = {
  travel: 'Travel', work: 'Work', studies: 'Studies', 'everyday-conversation': 'Everyday conversation',
};

export function LivePracticeView() {
  const { sessionId = '' } = useParams<{ sessionId: string }>();
  const location = useLocation();
  const navigationType = useNavigationType();
  const firstSpeakIntent: unknown = navigationType === 'POP' ? undefined : location.state?.firstSpeakIntent;
  const navigate = useNavigate();
  const client = useMemo(() => new LanguagePracticeClient(authSession), []);
  const turnController = useMemo(() => new LiveTurnController(), [sessionId]);
  const audioController = useRef(new ResponseAudioUrls());
  const audioPlayback = useRef<ResponseAudioPlayback | null>(null);
  if (!audioPlayback.current) audioPlayback.current = new ResponseAudioPlayback((speaking) => setPartnerSpeaking(speaking));
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [turnStatus, setTurnStatus] = useState('');
  const [pending, setPending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [recorderBusy, setRecorderBusy] = useState(false);
  const [learnerSpeaking, setLearnerSpeaking] = useState(false);
  const [partnerSpeaking, setPartnerSpeaking] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState('');
  const [clock, setClock] = useState({ now: 0, anchor: null as TimerAnchor | null });
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [messageEntry, setMessageEntry] = useState<{ sessionId: string; sequence: number } | null>(null);
  const [provisional, setProvisional] = useState<(TurnTranscriptProgress & { sessionId: string }) | null>(null);
  const progressRequest = useRef<object | null>(null);
  const audioElement = useRef<HTMLAudioElement>(null);
  const conversationHistoryRef = useRef<HTMLOListElement>(null);
  const sessionRef = useRef(session);
  const controllerRef = useRef(turnController);
  const requestInFlight = useRef<string | null>(null);
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const expiryCheckRequested = useRef(false);
  const navigatingToCompletion = useRef(false);
  const finishInFlight = useRef(false);
  sessionRef.current = session;
  controllerRef.current = turnController;

  const remainingMs = clock.anchor ? projectRemainingMs(clock.anchor, clock.now) : 0;
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const endingSoon = session?.status === 'ACTIVE' && remainingMs > 0 && remainingMs <= 20_000;
  const recorderBusyRef = useRef(recorderBusy);
  recorderBusyRef.current = recorderBusy;
  const singleResponse = session?.activity?.mode === 'single-response';
  const active = session?.status === 'ACTIVE' && (remainingMs > 0 || recorderBusy);
  const latestTurn = session?.turns[session.turns.length - 1];
  const liveTranscript = provisional?.sessionId === sessionId && provisional.clientTurnId === turnController.pending?.clientTurnId
    ? provisional.transcript : null;
  useEffect(() => {
    const history = conversationHistoryRef.current;
    if (liveTranscript && history) history.scrollTop = history.scrollHeight;
  }, [liveTranscript]);
  useEffect(() => {
    const history = conversationHistoryRef.current;
    // Scroll this panel only; never steal keyboard focus or move the whole page.
    if (history) history.scrollTop = history.scrollHeight;
  }, [sessionId, latestTurn?.sequence, latestTurn?.transcript, latestTurn?.assistantResponse]);


  const navigateToCompletion = useCallback((id: string) => {
    if (navigatingToCompletion.current) return;
    navigatingToCompletion.current = true;
    navigate(`/language-practice/sessions/${id}/complete`, { replace: true });
  }, [navigate]);

  const loadSession = useCallback(async () => {
    if (requestInFlight.current === sessionId || controllerRef.current.pending || recorderBusyRef.current) return;
    requestInFlight.current = sessionId;
    setRefreshing(true);
    if (!sessionRef.current) setLoading(true);
    setError('');
    const requestedSessionId = sessionId;
    try {
      const snapshot = await client.getSession(requestedSessionId, true);
      if (sessionIdRef.current !== requestedSessionId) return;
      setSession(snapshot);
      sessionRef.current = snapshot;
      const now = performance.now();
      setClock({ now, anchor: anchorTimer(snapshot.remainingMs, now) });
      expiryCheckRequested.current = snapshot.status !== 'ACTIVE' || snapshot.remainingMs === 0;
      if (snapshot.status === 'EXPIRED' || snapshot.status === 'COMPLETED') navigateToCompletion(requestedSessionId);
    } catch (cause) {
      if (sessionIdRef.current === requestedSessionId) {
        setError(cause instanceof LanguagePracticeClientError && cause.kind === 'not-found'
          ? 'This practice session could not be found.'
          : 'The session could not be refreshed. Your saved session remains unchanged.');
      }
    } finally {
      if (requestInFlight.current === requestedSessionId) requestInFlight.current = null;
      if (sessionIdRef.current === requestedSessionId) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [client, navigateToCompletion, sessionId]);

  useEffect(() => {
    setSession(null);
    sessionRef.current = null;
    setClock({ now: performance.now(), anchor: null });
    setError('');
    setTurnStatus('');
    setPending(false);
    setSubmitting(false);
    setFinishing(false);
    setRecorderBusy(false);
    setLearnerSpeaking(false);
    setProvisional(null);
    audioPlayback.current?.clear();
    finishInFlight.current = false;
    setAudioUrl(null);
    audioController.current.clear();
    setPlaybackError('');
    setLoading(true);
    expiryCheckRequested.current = false;
    navigatingToCompletion.current = false;
    void loadSession();
    return () => {
      progressRequest.current = null;
      audioElement.current?.pause();
      audioPlayback.current?.clear();
      audioController.current.clear();
    };
  }, [loadSession]);

  useEffect(() => {
    const updateClock = () => {
      const now = performance.now();
      setClock((current) => ({ ...current, now }));
    };
    const refreshOnFocus = () => { void loadSession(); };
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') void loadSession(); };
    const timer = window.setInterval(updateClock, 250);
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [loadSession]);

  useEffect(() => {
    if (session?.status === 'ACTIVE' && remainingMs === 0 && !expiryCheckRequested.current && !turnController.pending && !recorderBusyRef.current) {
      expiryCheckRequested.current = true;
      void loadSession();
    }
  }, [loadSession, remainingMs, session?.status, turnController]);

  useEffect(() => {
    if (!audioUrl) return;
    let activeEffect = true;
    void audioController.current.autoplay(async () => {
      if (!audioElement.current) throw new Error('Audio element is not ready');
      await audioElement.current.play();
    }).then((played) => {
      if (activeEffect && !played && audioController.current.manualReplayRequired) {
        setPlaybackError('Automatic playback did not start. Tap Replay response to listen.');
      }
    });
    return () => { activeEffect = false; };
  }, [audioUrl]);

  useEffect(() => {
    if (!audioUrl || !audioElement.current) {
      audioPlayback.current?.clear();
      return;
    }
    const detach = audioPlayback.current?.attach(audioElement.current);
    return () => {
      audioElement.current?.pause();
      detach?.();
    };
  }, [audioUrl]);

  const checkSameTurn = async (automatic: boolean) => {
    const controller = turnController;
    const requestedSessionId = sessionId;
    if (!controller.pending || controller.submitting) return;
    setSubmitting(true);
    setTurnStatus(automatic ? 'Sending your recorded turn…' : 'Checking the same recorded turn…');
    setError('');
    setProvisional(null);
    const request = {};
    progressRequest.current = request;
    const result = await controller.check(requestedSessionId, (id, blob, clientTurnId) => {
      const onTranscript = automatic && !singleResponse ? (progress: TurnTranscriptProgress) => {
        if (progressRequest.current !== request || controllerRef.current !== controller || progress.clientTurnId !== controller.pending?.clientTurnId) return;
        setProvisional({ ...progress, sessionId: id });
        setTurnStatus('');
      } : undefined;
      return onTranscript ? client.submitTurn(id, blob, clientTurnId, onTranscript) : client.submitTurn(id, blob, clientTurnId);
    });
    if (progressRequest.current !== request || controllerRef.current !== controller) return;
    progressRequest.current = null;
    setProvisional(null);
    setSubmitting(false);
    setPending(controller.pending !== null);
    if (result.kind === 'processing' || result.kind === 'completed' || result.kind === 'failed') {
      const response = result.response as LanguagePracticeTurnResponse;
      // Turn replies retain their legacy shape; only the session GET negotiates the immutable opener.
      const previous = sessionRef.current;
      const openingQuestion = previous?.id === response.session.id ? previous.openingQuestion : undefined;
      const snapshot = openingQuestion ? { ...response.session, openingQuestion } : response.session;
      setSession(snapshot);
      sessionRef.current = snapshot;
      const now = performance.now();
      setClock({ now, anchor: anchorTimer(snapshot.remainingMs, now) });
      expiryCheckRequested.current = snapshot.status !== 'ACTIVE' || snapshot.remainingMs === 0;
      if (result.kind === 'processing') {
        setTurnStatus('Your response is still on its way. Check again shortly.');
        return;
      }
      if (result.kind === 'failed') {
        setTurnStatus('This response could not be completed. Please record a new response if time remains.');
        audioController.current.clear();
        setAudioUrl(null);
      } else {
        setTurnStatus('');
        const nextUrl = audioController.current.replace(response);
        setAudioUrl(nextUrl);
        setPlaybackError('');
        setMessageEntry({ sessionId: requestedSessionId, sequence: response.sequence });
      }
      if (response.session.status === 'EXPIRED' || response.session.status === 'COMPLETED') navigateToCompletion(requestedSessionId);
    } else if (result.kind === 'repeat') {
      audioController.current.clear();
      setAudioUrl(null);
      setPlaybackError('');
      setTurnStatus('Sorry, please repeat your response.');
    } else if (result.kind === 'uncertain') {
      setTurnStatus('');
      if (result.cause instanceof LanguagePracticeClientError && result.cause.kind === 'unauthenticated') {
        setError('Please sign in, then check again to retrieve your response.');
      }
    }
  };

  const onRecorded = (blob: Blob) => {
    if (sessionIdRef.current !== sessionId) return;
    const turn = turnController.record(blob, active);
    if (!turn) return;
    setPending(true);
    setTurnStatus('Sending your recorded turn…');
    void checkSameTurn(true);
  };

  const replayAudio = async () => {
    if (recorderBusy) return;
    setPlaybackError('');
    const played = await audioController.current.replay(async () => {
      if (!audioElement.current) throw new Error('Audio element is not ready');
      await audioElement.current.play();
    });
    if (!played) setPlaybackError('Playback did not start. Tap Replay response to try again.');
  };

  const onRecorderBusyChange = useCallback((busy: boolean) => setRecorderBusy(busy), []);
  const onRecordingChange = useCallback((recording: boolean) => {
    onRecordingActivity(recording, audioElement.current, setLearnerSpeaking, () => setPartnerSpeaking(false), audioPlayback.current!);
  }, []);

  const finishPractice = async () => {
    if (finishInFlight.current || !active || turnController.pending || submitting || recorderBusy || sessionIdRef.current !== sessionId) return;
    finishInFlight.current = true;
    setFinishing(true);
    setError('');
    const requestedSessionId = sessionId;
    try {
      const result = await client.finishSession(requestedSessionId);
      if (sessionIdRef.current !== requestedSessionId) return;
      if (result.id === requestedSessionId && result.status === 'DISCARDED') {
        navigate('/language-practice', { replace: true });
        return;
      }
      if (result.id === requestedSessionId && (result.status === 'COMPLETED' || result.status === 'EXPIRED')) {
        navigateToCompletion(requestedSessionId);
      }
    } catch {
      if (sessionIdRef.current === requestedSessionId) {
        setError('We could not finish your practice just now. Try again, or refresh your session.');
      }
    } finally {
      if (sessionIdRef.current === requestedSessionId) {
        finishInFlight.current = false;
        setFinishing(false);
      }
    }
  };

  const sessionActions = <>
    <div className="group relative shrink-0">
      <Button type="button" variant="outline" size="icon" className="size-12 rounded-xl" aria-label="Refresh session" aria-describedby="refresh-session-help" disabled={refreshing || finishing || turnController.pending !== null} onClick={() => void loadSession()}>
        <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1" /></svg>
      </Button>
      <span id="refresh-session-help" role="tooltip" className="pointer-events-none absolute right-0 bottom-full z-20 mb-2 hidden whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus-within:block">{refreshing ? 'Refreshing session...' : 'Refresh session'}</span>
    </div>
    <div className="group relative shrink-0">
      <Button type="button" size="icon" className="size-12 rounded-xl" aria-label={session?.turns.length === 0 ? 'Exit practice' : 'Finish practice'} aria-describedby="finish-practice-help" disabled={!active || turnController.pending !== null || submitting || finishing || recorderBusy} onClick={() => void finishPractice()}>
        {session?.turns.length === 0 ? <LogOut className="size-5" aria-hidden="true" /> : <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 21V3M5 3h14l-3 5 3 5H5" /></svg>}
      </Button>
      <span id="finish-practice-help" role="tooltip" className="pointer-events-none absolute right-0 bottom-full z-20 mb-2 hidden whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus-within:block">{finishing ? 'Leaving practice...' : session?.turns.length === 0 ? 'Exit practice � discard without a report' : 'Finish practice'}</span>
    </div>
  </>;

  const activityImage = session && <SessionPracticeImage
      key={sessionId}
      sessionId={sessionId}
      topic={session.topic}
      learnerState={learnerSpeaking ? 'speaking' : partnerSpeaking ? 'listening' : 'idle'}
      partnerState={partnerSpeaking ? 'speaking' : learnerSpeaking ? 'listening' : 'idle'}
    />;

  const voiceControls = (
    <section className={singleResponse ? "grid min-w-0 gap-3 rounded-2xl border bg-card/90 p-4 shadow-sm" : "mt-4 grid min-w-0 shrink-0 justify-items-center gap-3 border-t pt-4 pb-1"} aria-label={singleResponse ? "Your response" : "Voice turn controls"}>
      {singleResponse && turnController.pending && <h2 className="text-base font-semibold">Your response</h2>}
      {!turnController.pending && !active && <p className="max-w-md text-center text-sm leading-6 text-muted-foreground">This session has expired. You can no longer record a new turn.</p>}
      {!turnController.pending && <PracticeRecorder key={sessionId} disabled={!active || finishing} onRecorded={onRecorded} onBusyChange={onRecorderBusyChange} onRecordingChange={onRecordingChange} actions={sessionActions} showRecordingProgress={singleResponse} autoStopOnSilence={!singleResponse} firstSpeakSessionId={singleResponse ? undefined : sessionId} firstSpeakIntent={!singleResponse && typeof firstSpeakIntent === 'number' ? firstSpeakIntent : undefined} />}
      {turnController.pending && <div className="flex w-full items-center justify-center gap-2"><Button type="button" variant="outline" disabled={submitting} onClick={() => void checkSameTurn(false)}>
        {submitting ? (singleResponse ? 'Submitting…' : 'Checking…') : (singleResponse ? 'Check submission' : 'Check for response')}
      </Button>{sessionActions}</div>}
      {error && <p className="text-center text-sm text-destructive" role="alert">{error}</p>}
      {turnStatus && !turnController.pending && <p className="max-w-lg text-center text-sm text-muted-foreground" role="status">{turnStatus}</p>}
      {audioUrl && <>
        <audio ref={audioElement} src={audioUrl} preload="none" hidden />
        {playbackError && <p className="text-center text-sm text-muted-foreground" role="status">{playbackError}</p>}
      </>}
    </section>
  );

  return (
    <main className="authenticated-page live-practice-page min-h-svh [overflow-wrap:anywhere] md:flex md:flex-col" aria-labelledby="session-title">
      <header className="mb-3 flex items-start justify-between gap-3 sm:mb-4">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-primary">{singleResponse ? 'Independent speaking assessment' : 'Timed English practice'}</p>
          <h1 id="session-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">{singleResponse ? 'Your independent response' : 'Your conversation'}</h1>
        </div>
        {session && !singleResponse && <div className="flex shrink-0 flex-col items-end gap-1">
          <div className={`rounded-full px-3 py-1.5 text-lg font-semibold tabular-nums ${endingSoon ? 'bg-destructive/10 text-destructive' : 'bg-secondary'}`} role="timer" aria-label="Time remaining">
            {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, '0')}
          </div>
          <span className="text-xs font-medium text-destructive" role="status">{endingSoon ? 'Ending soon' : ''}</span>
        </div>}
      </header>

      {loading && <p className="py-8 text-sm text-muted-foreground" role="status">Loading your practice session…</p>}
      {!loading && !session && <section className="grid gap-3 rounded-xl border p-5" role="alert">
        <h2 className="text-lg font-semibold">Practice session unavailable</h2>
        <p className="text-sm text-muted-foreground">{error || 'This practice session could not be loaded.'}</p>
        <Link className="app-action w-fit" to="/language-practice">Return to setup</Link>
      </section>}
      {session && <>
        <section className="mb-3 flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-label="Session details">
          <p><strong>Level</strong> <span className="text-muted-foreground">{session.level}</span></p>
          <p><strong>Topic</strong> <span className="text-muted-foreground">{topicLabels[session.topic] || session.topic}</span></p>
          {singleResponse ? <p><strong>Recording safety limit</strong> <span className="text-muted-foreground">10 minutes · stop manually</span></p> : <p><strong>Duration</strong> <span className="text-muted-foreground">{session.durationMinutes} minutes</span></p>}
          <p><strong>Task difficulty</strong> <span className="text-muted-foreground">{difficultyLabel(session.difficulty)}</span></p>
        </section>

        {singleResponse ? <div className="w-full max-w-6xl self-center space-y-4">
          <div className="overflow-hidden rounded-2xl border bg-card [&>section]:mb-0 [&>section]:rounded-none [&>section]:border-0">
            <section className="border-b bg-muted px-4 py-4 sm:px-6" aria-labelledby="response-goal-title">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Activity goal</p>
              <h2 id="response-goal-title" className="mt-1 text-xl font-semibold tracking-tight">{session.conversationTheme || topicLabels[session.topic] || session.topic}</h2>
              {!!session.parameters?.length && <ul className={`mt-2 max-w-prose space-y-1 text-sm leading-relaxed ${session.parameters.length > 1 ? 'list-disc pl-5' : ''}`}>
                {session.parameters.map(parameter => <li key={parameter.id}>{parameter.requirement}</li>)}
              </ul>}
            </section>
            {activityImage}
          </div>
          {voiceControls}
          {!!session.turns.length && <details className="rounded-2xl border bg-card px-4 py-2 text-sm">
            <summary className="cursor-pointer py-2 font-semibold text-primary">View submitted response</summary>
            <p className="pb-2">{session.turns[session.turns.length - 1].transcript || 'No transcript was saved for this response.'}</p>
          </details>}
        </div> : <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:flex-1 md:content-center md:items-stretch md:gap-x-6">
        <div className="min-w-0 [&>section]:mb-0 md:h-[var(--live-panel-height)] md:[&>section]:h-full md:[&>section>div]:h-full md:[&>section>div]:min-h-0">
          {activityImage}
        </div>

        <section aria-labelledby="conversation-title" className="flex h-[clamp(18rem,45svh,32rem)] min-h-0 min-w-0 flex-col rounded-2xl border bg-card/90 p-4 shadow-sm md:h-[var(--live-panel-height)] md:col-start-2 md:row-start-1">
          <div className="mb-4 flex shrink-0 items-center gap-2">
            <h2 id="conversation-title" className="text-lg font-semibold">Conversation so far</h2>
            <div className="group relative">
              <Button type="button" variant="ghost" size="icon" className="size-8 rounded-full text-muted-foreground" aria-label="About conversation history" aria-describedby="conversation-help">
                <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></svg>
              </Button>
              <span id="conversation-help" role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 hidden w-56 -translate-x-1/2 rounded-lg bg-slate-950 px-3 py-2 text-xs leading-5 text-white shadow-lg group-hover:block group-focus-within:block">Your completed conversation turns will appear here.</span>
            </div>
            <div className="ml-auto shrink-0">
              <Dialog.Root key={sessionId}>
                <span className="group relative inline-flex">
                  <Dialog.Trigger render={<Button type="button" variant="ghost" size="icon" className="size-9 rounded-lg" />} aria-label="Requirements" aria-describedby="requirements-tooltip">
                    <ClipboardList className="size-5" aria-hidden="true" />
                  </Dialog.Trigger>
                  <span id="requirements-tooltip" role="tooltip" className="pointer-events-none absolute right-0 top-full z-20 mt-2 hidden whitespace-nowrap rounded-lg bg-slate-950 px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus-within:block">Requirements</span>
                </span>
                <Dialog.Portal>
                  <Dialog.Backdrop className="app-dialog-backdrop fixed inset-0 z-40 bg-black/40" />
                  <Dialog.Popup className="app-dialog-motion fixed left-1/2 top-1/2 z-50 max-h-[90svh] w-[calc(100%_-_2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border bg-card p-5 shadow-xl sm:p-6">
                    <div className="flex items-start justify-between gap-3">
                      <Dialog.Title className="text-xl font-semibold">Activity instructions</Dialog.Title>
                      <Dialog.Close render={<Button type="button" variant="ghost" size="icon" />} aria-label="Close activity instructions"><X className="size-4" aria-hidden="true" /></Dialog.Close>
                    </div>
                    <Dialog.Description className="mt-2 text-sm text-muted-foreground">Review your activity and the requirements defined by your teacher.</Dialog.Description>
                    <h3 className="mt-5 font-semibold">{session.conversationTheme || topicLabels[session.topic] || session.topic}</h3>
                    {session.parameters?.length ? <ul className="mt-3 list-disc space-y-3 pl-5 text-sm leading-6 [overflow-wrap:anywhere]">{session.parameters.map(p => <li key={p.id}>{p.requirement}</li>)}</ul>
                      : <p className="mt-3 text-sm text-muted-foreground">No teacher-defined requirements were provided for this activity.</p>}
                  </Dialog.Popup>
                </Dialog.Portal>
              </Dialog.Root>
            </div>
          </div>
          {!!session.parameters?.length && (
            <section aria-labelledby="activity-goals-title" tabIndex={0} className="mb-3 max-h-36 shrink-0 overflow-y-auto rounded-xl border bg-muted px-3 py-2 text-sm [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring">
              <h3 id="activity-goals-title" className="font-semibold">Activity goals</h3>
              <ul className="mt-1 hidden list-disc flex-wrap gap-x-7 gap-y-1 pl-4 md:flex" data-goals="desktop">
                {session.parameters.slice(0, 3).map(parameter => <li key={parameter.id}>{parameter.requirement}</li>)}
              </ul>
              <div className="mt-1 md:hidden" data-goals="mobile">
                <p>{session.parameters[0].requirement}</p>
                {session.parameters.length > 1 && (
                  <details className="mt-1">
                    <summary className="w-fit cursor-pointer py-2 font-medium text-primary">See {session.parameters.length - 1} more {session.parameters.length === 2 ? 'goal' : 'goals'}</summary>
                    <ul className="list-disc space-y-1 pl-4">
                      {session.parameters.slice(1).map(parameter => <li key={parameter.id}>{parameter.requirement}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            </section>
          )}
          <ol ref={conversationHistoryRef} tabIndex={0} aria-label="Conversation history" className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto overscroll-contain pr-2">
              {(session.openingQuestion || location.state?.fallbackOpening === true) && <li className="min-w-0" data-practice-tutor-opening>
                <MessageContent className="min-w-0 max-w-prose [overflow-wrap:anywhere]"><MessageHeader>Conversation partner</MessageHeader><Bubble variant="secondary"><BubbleContent>{session.openingQuestion ?? fallbackConversationQuestion}</BubbleContent></Bubble></MessageContent>
              </li>}
              {session.turns.map((turn, index) => <li key={turn.sequence} className="min-w-0 motion-safe:data-[practice-message-entry=true]:animate-in motion-safe:data-[practice-message-entry=true]:fade-in motion-safe:data-[practice-message-entry=true]:slide-in-from-bottom-2 motion-safe:data-[practice-message-entry=true]:duration-300" data-practice-message-entry={messageEntry?.sessionId === sessionId && messageEntry.sequence === turn.sequence ? true : undefined}>
                <p className="mb-3 text-xs font-medium text-muted-foreground">Turn {turn.sequence}</p>
                <MessageGroup className="gap-3">
                  <Message align="end">
                    <MessageContent className="min-w-0 max-w-prose [overflow-wrap:anywhere]"><MessageHeader>You</MessageHeader><Bubble variant="tinted"><BubbleContent>{turn.transcript || 'No transcript was saved for this turn.'}</BubbleContent></Bubble></MessageContent>
                  </Message>
                  <Message align="start">
                    <MessageContent className="min-w-0 max-w-prose [overflow-wrap:anywhere]"><MessageHeader>Conversation partner</MessageHeader><Bubble variant="secondary"><BubbleContent>{turn.assistantResponse || 'No response text was saved for this turn.'}</BubbleContent></Bubble>{index === session.turns.length - 1 && audioUrl && <Button type="button" variant="ghost" size="icon" className="mt-1" title="Replay response" disabled={recorderBusy} onClick={() => void replayAudio()} aria-label="Replay response"><Volume2 aria-hidden="true" /></Button>}</MessageContent>
                  </Message>
                </MessageGroup>
              </li>)}
              {liveTranscript && <li className="min-w-0">
                <MessageGroup className="gap-3">
                  <Message align="end" className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2">
                    <MessageContent className="min-w-0 max-w-prose [overflow-wrap:anywhere]"><MessageHeader>You</MessageHeader><Bubble variant="tinted"><BubbleContent>{liveTranscript}</BubbleContent></Bubble></MessageContent>
                  </Message>
                  <Message align="start">
                    <MessageContent><MessageHeader>Conversation partner</MessageHeader><Bubble variant="secondary"><BubbleContent>
                      <span role="status" className="sr-only">Conversation partner is responding</span>
                      <span aria-hidden="true" className="inline-flex gap-1.5">
                        <span className="size-2 rounded-full bg-current motion-safe:animate-pulse" />
                        <span className="size-2 rounded-full bg-current motion-safe:animate-pulse [animation-delay:150ms]" />
                        <span className="size-2 rounded-full bg-current motion-safe:animate-pulse [animation-delay:300ms]" />
                      </span>
                    </BubbleContent></Bubble></MessageContent>
                  </Message>
                </MessageGroup>
              </li>}
            </ol>
          {voiceControls}
        </section>
        </div>}
      </>}
    </main>
  );
}
