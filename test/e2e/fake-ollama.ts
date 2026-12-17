/**
 * A tiny stand-in for Ollama's HTTP API, so E2E tests don't need a real model.
 * - `strictOrigins`: mimics Ollama without OLLAMA_ORIGINS (requests with an extension
 *   Origin header get 403; Chrome only sends that header on POSTs).
 * - Records every /api/chat body in `requests` for assertions.
 * - "use read_page" / "use screenshot" in the user request makes it call that tool.
 * - `script(steps)`: the next /api/chat requests answer with these steps, in order. Tool
 *   args may contain `{ $ref: 'button "Security"' }`, resolved to the ref of the first
 *   matching line in the newest page outline the model was sent.
 * - `done` in a script gets `actions_claimed: []` unless it sets its own. The follow-up that
 *   asks for the actions of an answer is answered from `setClaims` and kept in
 *   `claimRequests`, so it never uses up a step of the script.
 * - Models named "*notools*" have no native tool support (JSON fallback mode).
 * - Models named "*blind*" call tools but can't see images; "*vision*" see but have no tools.
 */
import { createServer, type Server } from 'node:http';

export interface ChatBody {
  model: string;
  think?: boolean | string;
  tools?: { function: { name: string } }[];
  format?: Record<string, unknown>;
  options?: { num_ctx?: number; num_predict?: number };
  messages: { role: string; content: string; images?: string[]; tool_name?: string }[];
}

/** $ref: regex for the outline line after "[N] "; after: only look past this regex's first match. */
export type ScriptArg = string | number | boolean | { $ref: string; after?: string } | { $match: string } | ScriptArg[] | { [k: string]: ScriptArg };

export type ScriptStep =
  /** Decide the step from what the model was sent (e.g. coordinates from a screenshot note). */
  | { dynamic: (messages: ChatBody['messages']) => ScriptStep }
  /** An HTTP error instead of a reply. */
  | { error: string; status?: number }
  /** Native tool calls (several = parallel calls in one reply). */
  | { calls: { name: string; args?: Record<string, ScriptArg> }[]; text?: string; delayMs?: number; thinking?: string }
  /** Plain text reply (also how JSON-fallback models "call" tools). */
  | { text: string; delayMs?: number; thinking?: string; cut?: boolean };

export interface FakeOllama {
  url: string;
  requests: ChatBody[];
  /** "Which actions does this answer claim?" follow-ups. */
  claimRequests: ChatBody[];
  /** What the follow-up is answered with (default: none). */
  setClaims(claims: { type: string; count?: number; name?: string }[]): void;
  /** Replace the script queue. */
  script(steps: ScriptStep[]): void;
  /** Steps not yet used. */
  remaining(): number;
  setStrictOrigins(v: boolean): void;
  /** What /api/ps reports for a loaded model. */
  setLoaded(v: { context_length: number; runner: string }): void;
  close(): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const THINKING = { values: [false, 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' };

/**
 * `alias`: list the agent model under a realistic name (for README screenshots).
 * `solo`: list only that model, as one without vision.
 */
export async function startFakeOllama(port = 0, opts: { alias?: string; solo?: boolean } = {}): Promise<FakeOllama> {
  const agentName = opts.alias ?? 'fake-agent:8b';
  let strict = false;
  let loaded = { context_length: 32768, runner: 'llamacpp' };
  const requests: ChatBody[] = [];
  let queue: ScriptStep[] = [];
  const claimRequests: ChatBody[] = [];
  let claims: object[] = [];

  /** Resolve { $ref } against the newest outline line matching the pattern. */
  const findRef = (pattern: string, after: string | undefined, messages: ChatBody['messages']): number => {
    const re = new RegExp(`\\[(\\d+)\\] ${pattern}`);
    for (let i = messages.length - 1; i >= 0; i--) {
      let text = messages[i]?.content ?? '';
      if (after) {
        const a = new RegExp(after).exec(text);
        if (!a) continue;
        text = text.slice(a.index);
      }
      const m = re.exec(text);
      if (m) return Number(m[1]);
    }
    throw new Error(`fake-ollama: no outline line matches ${pattern}`);
  };
  const resolve = (v: ScriptArg, messages: ChatBody['messages']): unknown => {
    if (Array.isArray(v)) return v.map((x) => resolve(x, messages));
    if (v && typeof v === 'object') {
      if ('$ref' in v && typeof v.$ref === 'string') return findRef(v.$ref, typeof v.after === 'string' ? v.after : undefined, messages);
      if ('$match' in v && typeof v.$match === 'string') {
        // First capture group of the regex in the newest message that matches, as a number.
        const re = new RegExp(v.$match);
        for (let i = messages.length - 1; i >= 0; i--) {
          const m = re.exec(messages[i]?.content ?? '');
          if (m?.[1]) return Number(m[1]);
        }
        throw new Error(`fake-ollama: nothing matches ${v.$match}`);
      }
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x as ScriptArg, messages)]));
    }
    return v;
  };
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
          { name: agentName, model: agentName, size: 5_000_000_000, details: { parameter_size: '8B', quantization_level: 'Q4_K_M', family: 'fake' } },
          ...(opts.solo
            ? []
            : [
                { name: 'fake-vision:7b', model: 'fake-vision:7b', size: 6_000_000_000, details: { parameter_size: '7B' } },
                { name: 'fake-other:8b', model: 'fake-other:8b', size: 5_000_000_000, details: { parameter_size: '8B' } },
              ]),
        ],
      });
      return;
    }
    if (req.url === '/api/ps') {
      json(200, { models: [agentName, 'fake-other:8b'].map((name) => ({ name, model: name, ...loaded })) });
      return;
    }
    if (req.url === '/api/show') {
      const { model } = JSON.parse(body) as { model: string };
      if (!model.startsWith('fake-') && model !== opts.alias) return json(404, { error: `model '${model}' not found` });
      if (model.includes('notools')) return json(200, { capabilities: ['completion'], model_info: { 'fake.context_length': 32768 } });
      // "*blind*": tools but no vision (dual-model tests).
      if (model.includes('blind')) return json(200, { capabilities: ['completion', 'tools'], model_info: { 'fake.context_length': 32768 } });
      json(
        200,
        model.includes('vision')
          ? { capabilities: ['completion', 'vision'], model_info: { 'fake.context_length': 32768 } }
          : { capabilities: ['completion', 'tools', 'thinking', ...(opts.solo ? [] : ['vision'])], thinking: THINKING, model_info: { 'fake.context_length': 32768 } },
      );
      return;
    }
    if (req.url === '/api/chat') {
      const chat = JSON.parse(body) as ChatBody;
      if (chat.format && 'actions_claimed' in ((chat.format.properties ?? {}) as object)) {
        claimRequests.push(chat);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ message: { role: 'assistant', content: JSON.stringify({ actions_claimed: claims }) }, done: false })}\n`);
        res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop' })}\n`);
        return;
      }
      requests.push(chat);
      const last = chat.messages.at(-1);
      const request = (last?.content ?? '').split('User request: ').at(-1) ?? '';
      const slow = request.includes('slow');
      const line = (o: object) => res.write(`${JSON.stringify(o)}\n`);
      const done = (n: number, reason = 'stop') => {
        line({ message: { role: 'assistant', content: '' }, done: true, done_reason: reason, prompt_eval_count: 12, eval_count: n, eval_duration: 500_000_000, total_duration: 600_000_000 });
        res.end();
      };

      let step = queue.shift();
      if (step && 'dynamic' in step) step = step.dynamic(chat.messages);
      if (step && 'error' in step) return json(step.status ?? 500, { error: step.error });
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      if (step && !('dynamic' in step)) {
        if (step.thinking) {
          for (const w of step.thinking.split(' ')) {
            line({ message: { role: 'assistant', content: '', thinking: `${w} ` }, done: false });
            await sleep(25);
          }
        }
        if (step.delayMs) await sleep(step.delayMs);
        if ('calls' in step) {
          let tool_calls;
          try {
            tool_calls = step.calls.map((c) => ({ function: { name: c.name, arguments: resolve((c.name === 'done' ? { actions_claimed: [], ...c.args } : (c.args ?? {})) as ScriptArg, chat.messages) } }));
          } catch (e) {
            line({ message: { role: 'assistant', content: String(e) }, done: false });
            return done(1);
          }
          line({ message: { role: 'assistant', content: step.text ?? '', tool_calls }, done: false });
          return done(5);
        }
        // {{ref:pattern}} in text → the ref number (for JSON-fallback scripts).
        let text = step.text;
        try {
          text = text.replace(/\{\{ref:(.+?)\}\}/g, (_, p: string) => String(findRef(p, undefined, chat.messages)));
        } catch (e) {
          text = String(e);
        }
        line({ message: { role: 'assistant', content: text }, done: false });
        return done(5, step.cut ? 'length' : 'stop');
      }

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
    claimRequests,
    setClaims: (v) => void (claims = v),
    script: (steps) => void (queue = [...steps]),
    remaining: () => queue.length,
    setStrictOrigins: (v) => void (strict = v),
    setLoaded: (v) => void (loaded = v),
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
