import { useEffect, useRef, useState } from 'react';
import { authSession } from '../../auth-session';
import { Button } from '../../components/ui/button';
import { Bubble, BubbleContent } from '../../components/ui/bubble';
import { MessageContent, MessageHeader } from '../../components/ui/message';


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

export function ConversationOpening({ question, autoPlay = false, disabled = false }: { question: string; autoPlay?: boolean; disabled?: boolean }) {
  const playback = useRef<Playback>({ generation: 0, pending: false });
  const autoAttempted = useRef(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'played' | 'unavailable'>('idle');
  useEffect(() => {
    const active = playback.current;
    setStatus('idle');
    return () => stopPlayback(active);
  }, [question, disabled]);

  async function listen() {
    if (!question || disabled) return;
    const active = playback.current;
    if (active.pending) return;
    if (active.audio) { stopPlayback(active); setStatus('played'); return; }
    const generation = ++active.generation;
    active.pending = true;
    setStatus('loading');
    const finish = (next: 'played' | 'unavailable') => {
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
      audio.onended = () => finish('played');
      audio.onerror = () => finish('unavailable');
      await audio.play();
      if (active.generation === generation) {
        active.pending = false;
        setStatus('playing');
      }
    } catch { finish('unavailable'); }
  }

  useEffect(() => {
    if (!autoPlay || disabled || autoAttempted.current) return;
    // Strict Mode's disposable effect is cleaned up before this microtask.
    let active = true;
    queueMicrotask(() => {
      if (!active || autoAttempted.current) return;
      autoAttempted.current = true;
      void listen();
    });
    return () => { active = false; };
  }, [autoPlay, disabled, question]);

  return <li className="min-w-0" data-practice-tutor-opening>
    <MessageContent className="min-w-0 max-w-prose [overflow-wrap:anywhere]">
      <MessageHeader>Conversation partner</MessageHeader>
      <Bubble variant="secondary"><BubbleContent><span lang="en">{question}</span></BubbleContent></Bubble>
      {(status === 'loading' || status === 'playing' || status === 'unavailable' || (status === 'idle' && !autoPlay)) &&
        <Button type="button" variant="ghost" size="sm" className="mt-1 min-h-10 w-fit" disabled={disabled || status === 'loading'} onClick={() => void listen()}>
          {status === 'loading' ? 'Preparing audio…' : status === 'playing' ? 'Stop audio' : 'Listen'}
        </Button>}
      {status === 'unavailable' && <p role="status" className="mt-2 text-sm text-muted-foreground">Audio is unavailable. You can read the question and start speaking.</p>}
    </MessageContent>
  </li>;
}
