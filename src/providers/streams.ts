/** Split a byte stream into text lines, handling chunks that end mid-line or mid-UTF-8 char. */
export async function* readLines(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const onAbort = () => void reader.cancel().catch(() => {});
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        yield line;
      }
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    buffer += decoder.decode();
    if (buffer.length > 0) yield buffer.replace(/\r$/, '');
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

/** Newline-delimited JSON (Ollama streaming). Yields parsed objects; skips blank lines. */
export async function* readNdjson(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<unknown, void, undefined> {
  for await (const line of readLines(body, signal)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    yield JSON.parse(trimmed) as unknown;
  }
}

/**
 * Server-sent events (OpenAI-compatible streaming). Yields each event's joined `data:`
 * payload and stops at `[DONE]`.
 */
export async function* readSse(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<string, void, undefined> {
  let data: string[] = [];
  for await (const line of readLines(body, signal)) {
    if (line === '') {
      if (data.length) {
        const payload = data.join('\n');
        data = [];
        if (payload === '[DONE]') return;
        yield payload;
      }
      continue;
    }
    if (line.startsWith(':')) continue; // comment / keep-alive
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length) {
    const payload = data.join('\n');
    if (payload !== '[DONE]') yield payload;
  }
}
