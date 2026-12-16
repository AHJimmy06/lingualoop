import { useEffect, useRef, useState } from 'react';
import { authSession } from '../../auth-session';
import { Button } from '../../components/ui/button';

type Playback = { generation: number; pending: boolean; audio?: HTMLAudioElement; url?: string };
function stopPlayback(playback: Playback) {
  playback.generation++;
  playback.pending = false;
  if (playback.audio) {
    playback.audio.onended = null;
    playback.audio.onerror = null;
    playback.audio.pause();
  }
  if (playback.url) URL.revokeObjectURL(playback.url);
  playback.audio = undefined;
  playback.url = undefined;
}

export function ConversationOpening({ question, goal, disabled = false }: { question?: string; goal?: string; disabled?: boolean }) {
  const playback = useRef<Playback>({ generation: 0, pending: false });
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'unavailable'>('idle');
  useEffect(() => {
    const active = playback.current;
    setStatus('idle');
    return () => stopPlayback(active);
  }, [question, disabled]);

  async function listen() {
    if (!question || disabled) return;
    const active = playback.current;
    if (active.pending) return;
    if (active.audio) { stopPlayback(active); setStatus('idle'); return; }
    const generation = ++active.generation;
    active.pending = true;
    setStatus('loading');
    const finish = (next: 'idle' | 'unavailable') => {
      if (active.generation !== generation) return;
      stopPlayback(active);
      setStatus(next);
    };
    try {
      const result = await authSession.synthesize('en', question);
      if (active.generation !== generation) return;
      if (!result.ok) { finish('unavailable'); return; }
      active.url = URL.createObjectURL(result.wav);
      const audio = new Audio(active.url);
      active.audio = audio;
      audio.onended = () => finish('idle');
      audio.onerror = () => finish('unavailable');
      await audio.play();
      if (active.generation === generation) {
        active.pending = false;
        setStatus('playing');
      }
    } catch { finish('unavailable'); }
  }

  return <aside className="my-3 min-w-0 rounded-xl border bg-muted/40 p-4 [overflow-wrap:anywhere]" aria-label={question ? 'Tutor opening' : 'How to start'}>
    <p className="text-xs font-semibold text-muted-foreground">{question ? 'Conversation partner' : 'How to start'}</p>
    {question ? <>
      <p className="mt-1" lang="en">{question}</p>
      <Button type="button" variant="outline" size="sm" className="mt-3 min-h-10" disabled={disabled || status === 'loading'} onClick={() => void listen()}>
        {status === 'loading' ? 'Preparing audio…' : status === 'playing' ? 'Stop audio' : 'Listen'}
      </Button>
      {status === 'unavailable' && <p role="status" className="mt-2 text-sm text-muted-foreground">Audio is unavailable. You can read the question and start speaking.</p>}
    </> : <>
      <p className="mt-1">Start with a short greeting, then say one thing about the practice topic.</p>
      {goal && <p className="mt-1 text-sm text-muted-foreground">First goal: {goal}</p>}
    </>}
  </aside>;
}
