/**
 * A tiny stand-in for Ollama's HTTP API, so E2E tests don't need a real model.
 * - `strictOrigins`: mimics Ollama without OLLAMA_ORIGINS (requests with an extension
 *   Origin header get 403; Chrome only sends that header on POSTs).
 * - Records every /api/chat body in `requests` for assertions.
 * - "use read_page" / "use screenshot" in the user request makes it call that tool.
 */
import { createServer, type Server } from 'node:http';

export interface ChatBody {
  model: string;
  think?: boolean | string;
  tools?: { function: { name: string } }[];
  messages: { role: string; content: string; images?: string[]; tool_name?: string }[];
}

export interface FakeOllama {
  url: string;
  requests: ChatBody[];
  setStrictOrigins(v: boolean): void;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const THINKING = { values: [false, 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' };

export async function startFakeOllama(port = 0): Promise<FakeOllama> {
  let strict = false;
  const requests: ChatBody[] = [];
  const server: Server = createServer(async (req, res) => {
    const origin = req.headers.origin ?? '';
    if (strict && origin.startsWith('chrome-extension://')) {
      res.writeHead(403).end();
      return;
    }
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const json = (code: number, o: object) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));

    if (req.url === '/api/tags') {
      json(200, {
        models: [
          { name: 'fake-agent:8b', model: 'fake-agent:8b', size: 5_000_000_000, details: { parameter_size: '8B', quantization_level: 'Q4_K_M', family: 'fake' } },
          { name: 'fake-vision:7b', model: 'fake-vision:7b', size: 6_000_000_000, details: { parameter_size: '7B' } },
        ],
      });
      return;
    }
    if (req.url === '/api/ps') {
      json(200, { models: [{ name: 'fake-agent:8b', model: 'fake-agent:8b', context_length: 12288 }] });
      return;
    }
    if (req.url === '/api/show') {
      const { model } = JSON.parse(body) as { model: string };
      if (!model.startsWith('fake-')) return json(404, { error: `model '${model}' not found` });
      json(
        200,
        model.includes('vision')
          ? { capabilities: ['completion', 'vision'], model_info: { 'fake.context_length': 32768 } }
          : { capabilities: ['completion', 'tools', 'thinking', 'vision'], thinking: THINKING, model_info: { 'fake.context_length': 32768 } },
      );
      return;
    }
    if (req.url === '/api/chat') {
      const chat = JSON.parse(body) as ChatBody;
      requests.push(chat);
      const last = chat.messages.at(-1);
      const request = (last?.content ?? '').split('User request: ').at(-1) ?? '';
      const slow = request.includes('slow');
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const line = (o: object) => res.write(`${JSON.stringify(o)}\n`);
      const done = (n: number) => {
        line({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 12, eval_count: n, eval_duration: 500_000_000, total_duration: 600_000_000 });
        res.end();
      };

      if (last?.role === 'user' && /use (read_page|screenshot)/.test(request)) {
        const name = /use (read_page|screenshot)/.exec(request)?.[1] ?? 'read_page';
        line({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: name === 'read_page' ? { filter: 'interactive' } : {} } }] }, done: false });
        return done(5);
      }
      if (last?.role === 'tool') {
        const imgs = last.images?.length ? ` with ${last.images.length} image(s)` : '';
        line({ message: { role: 'assistant', content: `Tool ${last.tool_name} returned${imgs}: ${last.content.slice(0, 80).replace(/\s+/g, ' ')}` }, done: false });
        return done(10);
      }

      line({ message: { role: 'assistant', content: '', thinking: 'Considering the question.' }, done: false });
      const seen = last?.images?.length ? ` I received ${last.images.length} screenshot(s).` : '';
      const words = `**Echo:** ${request}. This reply is streamed${slow ? ' very slowly so you can press Stop' : ''}.${seen}`.split(' ');
      for (const w of words) {
        if (res.destroyed) return;
        line({ message: { role: 'assistant', content: `${w} ` }, done: false });
        await sleep(slow ? 400 : 10);
      }
      return done(words.length);
    }
    json(404, { error: 'not found' });
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  return {
    url: `http://127.0.0.1:${actualPort}`,
    requests,
    setStrictOrigins: (v) => void (strict = v),
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

// Run standalone for manual testing: `npx tsx test/e2e/fake-ollama.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  void startFakeOllama(11555).then((f) => console.log(`fake Ollama on ${f.url}`));
}
