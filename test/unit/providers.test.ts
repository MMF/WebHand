import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaProvider } from '../../src/providers/ollama';
import { OpenAICompatProvider } from '../../src/providers/openaiCompat';
import type { ChatChunk } from '../../src/providers/types';
import { LocalPilotError } from '../../src/shared/errors';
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
    expect(err).toBeInstanceOf(LocalPilotError);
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
