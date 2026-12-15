import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaProvider } from '../../src/providers/ollama';
import { OpenAICompatProvider } from '../../src/providers/openaiCompat';
import type { ChatChunk } from '../../src/providers/types';
import { WebHandError } from '../../src/shared/errors';
import { collect, streamOf } from './helpers';

const signal = new AbortController().signal;
const req = { model: 'm', messages: [{ role: 'user' as const, content: 'hi' }], temperature: 0.2, numCtx: 8192, signal };

afterEach(() => vi.unstubAllGlobals());

function mockFetch(res: Response | Error) {
  const fn = vi.fn(async () => {
    if (res instanceof Error) throw res;
    return res;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('OllamaProvider', () => {
  const p = new OllamaProvider({ type: 'ollama', baseUrl: 'http://localhost:11434/', apiKey: '' });

  it('streams thinking and content, then done with stats; sends num_ctx', async () => {
    const fetch = mockFetch(
      new Response(
        streamOf(
          '{"message":{"role":"assistant","content":"","thinking":"hmm"},"done":false}\n',
          '{"message":{"role":"assistant","content":"Hel"},"done":false}\n{"message":{"role":"assistant","content":"lo"},"done":false}\n',
          '{"message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":10,"eval_count":20,"eval_duration":2000000000,"total_duration":3000000000}\n',
        ),
      ),
    );
    const chunks = await collect(p.chat(req));
    expect(chunks).toEqual<ChatChunk[]>([
      { type: 'thinking', text: 'hmm' },
      { type: 'content', text: 'Hel' },
      { type: 'content', text: 'lo' },
      { type: 'done', stats: { promptTokens: 10, completionTokens: 20, tokensPerSecond: 10, totalMs: 3000 } },
    ]);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(JSON.parse(init.body as string)).toMatchObject({ stream: true, options: { num_ctx: 8192, temperature: 0.2 } });
  });

  it('surfaces mid-stream errors', async () => {
    mockFetch(new Response(streamOf('{"error":"model crashed"}\n')));
    await expect(collect(p.chat(req))).rejects.toThrow('model crashed');
  });

  it('throws CORS_BLOCKED on 403', async () => {
    mockFetch(new Response('', { status: 403 }));
    await expect(p.listModels()).rejects.toMatchObject({ code: 'CORS_BLOCKED' });
  });

  it('detects CORS on listModels even though the GET succeeds (POST probe gets 403)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'POST' ? new Response('', { status: 403 }) : Response.json({ models: [] }),
      ),
    );
    await expect(p.listModels()).rejects.toMatchObject({ code: 'CORS_BLOCKED' });
  });

  it('treats a 404 from the probe as "origin allowed"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === 'POST' ? Response.json({ error: 'model not found' }, { status: 404 }) : Response.json({ models: [] }),
      ),
    );
    await expect(p.listModels()).resolves.toEqual([]);
  });

  it('throws PROVIDER_UNREACHABLE when fetch fails', async () => {
    mockFetch(new TypeError('Failed to fetch'));
    const err = await p.listModels().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WebHandError);
    expect(err).toMatchObject({ code: 'PROVIDER_UNREACHABLE' });
  });

  it('lists models, skipping embedding models', async () => {
    mockFetch(
      Response.json({
        models: [
          { name: 'qwen3:8b', model: 'qwen3:8b', size: 5e9, details: { parameter_size: '8.2B', quantization_level: 'Q4_K_M', family: 'qwen3' } },
          { name: 'nomic-embed-text:latest', model: 'nomic-embed-text:latest', size: 1e8, details: {} },
        ],
      }),
    );
    expect(await p.listModels()).toEqual([
      { id: 'qwen3:8b', sizeBytes: 5e9, parameterSize: '8.2B', quantization: 'Q4_K_M', family: 'qwen3' },
    ]);
  });

  it('reads capabilities and context length from /api/show', async () => {
    mockFetch(
      Response.json({
        capabilities: ['completion', 'tools', 'thinking', 'bogus'],
        details: { parameter_size: '8.2B' },
        model_info: { 'qwen3.context_length': 40960 },
      }),
    );
    expect(await p.describeModel('qwen3:8b')).toMatchObject({
      capabilities: ['completion', 'tools', 'thinking'],
      contextLength: 40960,
    });
  });
});

describe('OpenAICompatProvider', () => {
  it('adds /v1 when missing, streams SSE deltas and reasoning, reports usage', async () => {
    const fetch = mockFetch(
      new Response(
        streamOf(
          'data: {"choices":[{"delta":{"reasoning_content":"think"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":1}}\n\ndata: [DONE]\n\n',
        ),
      ),
    );
    const p = new OpenAICompatProvider({ type: 'openai', baseUrl: 'http://localhost:8080', apiKey: 'k' });
    const chunks = await collect(p.chat(req));
    expect(chunks.slice(0, 2)).toEqual([
      { type: 'thinking', text: 'think' },
      { type: 'content', text: 'Hi' },
    ]);
    expect(chunks[2]).toMatchObject({ type: 'done', stats: { promptTokens: 3, completionTokens: 1 } });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
  });
});

describe('tool calling', () => {
  it('Ollama: parses tool_calls (object or string arguments) and sends tools', async () => {
    const fetch = mockFetch(
      new Response(
        streamOf(
          '{"message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"read_page","arguments":{"filter":"all"}}}]},"done":false}\n',
          '{"message":{"role":"assistant","content":"","tool_calls":[{"id":"x1","function":{"name":"get_text","arguments":"{\\"max_chars\\":900}"}}]},"done":false}\n',
          '{"message":{"content":""},"done":true}\n',
        ),
      ),
    );
    const p = new OllamaProvider({ type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '' });
    const tools = [{ name: 'read_page', description: 'd', parameters: { type: 'object' as const, properties: {} } }];
    const chunks = await collect(p.chat({ ...req, tools }));
    expect(chunks.filter((c) => c.type === 'tool_call')).toEqual([
      { type: 'tool_call', call: { id: 'call_1', name: 'read_page', arguments: { filter: 'all' } } },
      { type: 'tool_call', call: { id: 'x1', name: 'get_text', arguments: { max_chars: 900 } } },
    ]);
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as { tools: unknown[] };
    expect(body.tools).toEqual([{ type: 'function', function: tools[0] }]);
  });

  it('Ollama: replays assistant tool calls and tool results in its own format', async () => {
    const fetch = mockFetch(new Response(streamOf('{"message":{"content":"ok"},"done":true}\n')));
    const p = new OllamaProvider({ type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '' });
    await collect(
      p.chat({
        ...req,
        messages: [
          { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'screenshot', arguments: {} }] },
          { role: 'tool', content: 'Screenshot attached.', toolName: 'screenshot', toolCallId: 'c1', images: ['AAAA'] },
        ],
      }),
    );
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as { messages: unknown[] };
    expect(body.messages).toEqual([
      { role: 'assistant', content: '', tool_calls: [{ function: { name: 'screenshot', arguments: {} } }] },
      { role: 'tool', content: 'Screenshot attached.', tool_name: 'screenshot', images: ['AAAA'] },
    ]);
  });

  it('OpenAI-compatible: assembles streamed tool-call fragments', async () => {
    mockFetch(
      new Response(
        streamOf(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"read_","arguments":"{\\"fil"}}]}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"page","arguments":"ter\\":\\"all\\"}"}}]}}]}\n\n',
          'data: [DONE]\n\n',
        ),
      ),
    );
    const p = new OpenAICompatProvider({ type: 'openai', baseUrl: 'http://localhost:1234/v1', apiKey: '' });
    const chunks = await collect(p.chat(req));
    expect(chunks.find((c) => c.type === 'tool_call')).toEqual({ type: 'tool_call', call: { id: 'call_a', name: 'read_page', arguments: { filter: 'all' } } });
  });
});

describe('loaded (/api/ps)', () => {
  const p = new OllamaProvider({ type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '' });
  it('reads context_length of the loaded model, matching :latest-less names', async () => {
    mockFetch(Response.json({ models: [{ name: 'other:7b', model: 'other:7b', context_length: 4096 }, { name: 'qwen4:35b-a3b-nvfp4', model: 'qwen4:35b-a3b-nvfp4', context_length: 65536, runner: 'mlx' }] }));
    expect(await p.loaded('qwen4:35b-a3b-nvfp4')).toEqual({ contextLength: 65536, runner: 'mlx' });
  });
  it('is undefined when the model is not loaded or the server is old', async () => {
    mockFetch(Response.json({ models: [] }));
    expect(await p.loaded('brand-new-model:1b')).toBeUndefined();
    mockFetch(new Response('', { status: 404 }));
    expect(await p.loaded('x')).toBeUndefined();
  });
});
