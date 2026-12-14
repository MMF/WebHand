/**
 * A tiny stand-in for Ollama's HTTP API, so E2E tests don't need a real model.
 * `strictOrigins: true` mimics Ollama without OLLAMA_ORIGINS: extension origins get 403.
 */
import { createServer, type Server } from 'node:http';

export interface FakeOllama {
  url: string;
  setStrictOrigins(v: boolean): void;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startFakeOllama(port = 0): Promise<FakeOllama> {
  let strict = false;
  const server: Server = createServer(async (req, res) => {
    const origin = req.headers.origin ?? '';
    if (strict && origin.startsWith('chrome-extension://')) {
      res.writeHead(403).end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += String(chunk);

    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          models: [
            { name: 'fake-agent:8b', model: 'fake-agent:8b', size: 5_000_000_000, details: { parameter_size: '8B', quantization_level: 'Q4_K_M', family: 'fake' } },
            { name: 'fake-vision:7b', model: 'fake-vision:7b', size: 6_000_000_000, details: { parameter_size: '7B' } },
          ],
        }),
      );
      return;
    }
    if (req.url === '/api/show') {
      const { model } = JSON.parse(body) as { model: string };
      if (!model.startsWith('fake-')) {
        res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: `model '${model}' not found` }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          capabilities: model.includes('vision') ? ['completion', 'vision'] : ['completion', 'tools', 'thinking'],
          model_info: { 'fake.context_length': 32768 },
        }),
      );
      return;
    }
    if (req.url === '/api/chat') {
      const { messages } = JSON.parse(body) as { messages: { role: string; content: string }[] };
      const last = messages.at(-1)?.content ?? '';
      const slow = last.includes('slow');
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const line = (o: object) => res.write(`${JSON.stringify(o)}\n`);
      line({ message: { role: 'assistant', content: '', thinking: 'Considering the question.' }, done: false });
      const words = `**Echo:** ${last}. This reply is streamed${slow ? ' very slowly so you can press Stop' : ''}.`.split(' ');
      for (const w of words) {
        if (res.destroyed) return;
        line({ message: { role: 'assistant', content: `${w} ` }, done: false });
        await sleep(slow ? 400 : 15);
      }
      line({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 12, eval_count: words.length, eval_duration: 500_000_000, total_duration: 600_000_000 });
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    url: `http://127.0.0.1:${actualPort}`,
    setStrictOrigins: (v) => void (strict = v),
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

// Run standalone for manual testing: `npx tsx test/e2e/fake-ollama.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  void startFakeOllama(11555).then((f) => console.log(`fake Ollama on ${f.url}`));
}
