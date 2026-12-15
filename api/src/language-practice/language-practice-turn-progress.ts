import type { ServerResponse } from 'node:http';

export type PracticeTranscriptEvent = {
  type: 'transcript';
  clientTurnId: string;
  turnId: string;
  transcript: string;
};

export type PracticeTurnErrorCode = 'repeat_response';

type PracticeTurnEvent = PracticeTranscriptEvent
  | { type: 'result'; result: unknown }
  | { type: 'error'; status: number; code?: PracticeTurnErrorCode };

/** Owns response writes only. Delivery failures must not interrupt inference or persistence. */
export class PracticeTurnProgressResponse {
  private writeFailed = false;

  constructor(private readonly response: ServerResponse) {
    response.on('error', () => { this.writeFailed = true; });
  }

  get started(): boolean {
    return this.response.headersSent;
  }

  get closed(): boolean {
    return this.writeFailed || this.response.destroyed || this.response.writableEnded;
  }

  send(event: PracticeTurnEvent): void {
    if (this.closed) return;
    try {
      const line = `${JSON.stringify(event)}\n`;
      if (!this.started) {
        this.response.statusCode = 201;
        this.response.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        this.response.setHeader('Cache-Control', 'private, no-store');
        this.response.setHeader('X-Accel-Buffering', 'no');
      }
      if (event.type === 'transcript') this.response.write(line);
      else this.response.end(line);
    } catch {
      // A broken response is not a turn failure. Close it so the client can reconcile.
      this.writeFailed = true;
      this.response.destroy();
    }
  }
}
