const FIRST_SPEAK_INTENT_MS = 15_000;
let sequence = 0;
let intent: { sessionId: string; token: number; expiresAt: number } | null = null;

/** In-memory permission from the explicit first Speak click; never survives a reload. */
export function armFirstSpeakIntent(sessionId: string): number {
  const token = ++sequence;
  intent = { sessionId, token, expiresAt: performance.now() + FIRST_SPEAK_INTENT_MS };
  return token;
}

export function consumeFirstSpeakIntent(sessionId: string, token: number): boolean {
  if (intent && intent.expiresAt <= performance.now()) intent = null;
  if (intent?.sessionId !== sessionId || intent.token !== token) return false;
  intent = null;
  return true;
}
