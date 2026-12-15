const MAX_STREAM_BYTES = 64 * 1024 * 1024;
const MAX_STREAM_MS = 20 * 60 * 1000;

/** Read UTF-8 NDJSON without waiting for the response body to finish. */
export async function* readTurnProgressFrames(response: Response): AsyncGenerator<unknown> {
  if (response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/x-ndjson' || !response.body) {
    throw new Error('Invalid turn progress stream.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, MAX_STREAM_MS);
  let totalBytes = 0;
  let parts: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        decoder.decode();
        if (parts.length) throw new Error('Incomplete turn progress frame.');
        return;
      }
      totalBytes += value.byteLength;
      if (totalBytes > MAX_STREAM_BYTES) throw new Error('Turn progress stream is too large.');
      const text = decoder.decode(value, { stream: true });
      let start = 0;
      for (let end = text.indexOf('\n', start); end !== -1; end = text.indexOf('\n', start)) {
        parts.push(text.slice(start, end));
        yield JSON.parse(parts.join('')) as unknown;
        parts = [];
        start = end + 1;
      }
      if (start < text.length) parts.push(text.slice(start));
    }
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
