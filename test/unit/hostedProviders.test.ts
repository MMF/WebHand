import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider, effortFor, toAnthropicMessages, toModelInfo } from '../../src/providers/anthropic';
import { apiBase, parseModel, refusedField } from '../../src/providers/openaiCompat';
import { isLocalUrl, presetFor, PRESETS } from '../../src/providers/presets';
import type { ChatChunk } from '../../src/providers/types';

type Caps = Parameters<typeof toModelInfo>[0];
const sup = (supported: boolean) => ({ supported });
function modelInfo(over: Partial<Record<string, unknown>> = {}): Caps {
  return {
    id: 'claude-test',
    type: 'model',
    display_name: 'Claude Test',
    created_at: '2026-01-01T00:00:00Z',
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    allowed_fallback_models: ['claude-other'],
    capabilities: {
      image_input: sup(true),
      structured_outputs: sup(true),
      thinking: { supported: true, types: { adaptive: sup(true), disabled: sup(false), enabled: sup(false), between_tools: sup(false) } },
      effort: { supported: true, low: sup(true), medium: sup(true), high: sup(true), xhigh: sup(true), max: sup(true) },
    },
    ...over,
  } as unknown as Caps;
}

describe('provider presets', () => {
  it('Ollama is the default and every hosted preset needs a key', () => {
    expect(PRESETS[0]?.id).toBe('ollama');
    for (const p of PRESETS.filter((x) => !x.local && x.id !== 'custom')) {
      expect(p.needsKey).toBe(true);
      expect(p.baseUrl).toMatch(/^https:\/\//);
    }
    expect(PRESETS.map((p) => p.id)).toEqual(expect.arrayContaining(['ollama', 'anthropic', 'openai', 'deepseek', 'gemini', 'mistral', 'groq', 'openrouter']));
  });
  it('maps configs saved before presets existed', () => {
    expect(presetFor({ type: 'ollama', baseUrl: 'http://localhost:11434' }).id).toBe('ollama');
    expect(presetFor({ type: 'openai', baseUrl: 'http://localhost:1234/v1' }).id).toBe('lmstudio');
    expect(presetFor({ type: 'openai', baseUrl: 'http://10.0.0.5:9000/v1' }).id).toBe('custom');
  });
  it('tells local from hosted URLs', () => {
    expect(isLocalUrl('http://localhost:11434')).toBe(true);
    expect(isLocalUrl('http://192.168.1.20:1234/v1')).toBe(true);
    expect(isLocalUrl('https://api.deepseek.com/v1')).toBe(false);
  });
});

describe('OpenAI-compatible client', () => {
  it('adds /v1 only to bare server URLs', () => {
    expect(apiBase('http://localhost:1234')).toBe('http://localhost:1234/v1');
    expect(apiBase('http://localhost:1234/v1/')).toBe('http://localhost:1234/v1');
    expect(apiBase('https://generativelanguage.googleapis.com/v1beta/openai')).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
    expect(apiBase('https://api.groq.com/openai/v1')).toBe('https://api.groq.com/openai/v1');
  });
  it('keeps what /models reports (OpenRouter, Mistral, Gemini ids)', () => {
    expect(parseModel({ id: 'a/b', context_length: 131072, architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'] })).toEqual({
      id: 'a/b',
      contextLength: 131072,
      capabilities: ['completion', 'vision', 'tools'],
    });
    expect(parseModel({ id: 'mistral-large', max_context_length: 128000, capabilities: { function_calling: true, vision: false } })).toMatchObject({ contextLength: 128000, capabilities: ['completion', 'tools'] });
    expect(parseModel({ id: 'models/gemini-x' }).id).toBe('gemini-x');
  });
  it('recognises which optional field a server refused', () => {
    expect(refusedField("HTTP 400: Unsupported value: 'temperature' does not support 0.2", { temperature: 0.2 })).toBe('temperature');
    expect(refusedField('HTTP 400: response_format type json_schema is unavailable', { response_format: { type: 'json_schema' } })).toBe('json_schema');
    expect(refusedField('HTTP 400: response_format is not supported', { response_format: { type: 'json_object' } })).toBe('response_format');
    expect(refusedField('HTTP 401: bad key temperature', { temperature: 1 })).toBeUndefined();
  });
});

describe('Claude: model capabilities from the Models API', () => {
  it('context, vision and effort levels come from the API, not the model name', () => {
    expect(toModelInfo(modelInfo())).toMatchObject({
      contextLength: 1_000_000,
      capabilities: ['completion', 'tools', 'vision', 'thinking'],
      thinking: { values: ['low', 'medium', 'high', 'xhigh', 'max'] },
    });
    const noXhigh = modelInfo();
    (noXhigh.capabilities as unknown as { effort: { xhigh: unknown } }).effort.xhigh = null;
    expect(effortFor('xhigh', noXhigh)).toBeUndefined();
    expect(effortFor('low', noXhigh)).toBe('low');
    expect(effortFor(true, noXhigh)).toBeUndefined();
  });
});

describe('Claude: history conversion', () => {
  it('system prompt, images, tool results first, raw turns replayed unchanged', () => {
    const raw = [{ type: 'thinking', thinking: 't', signature: 'sig' }, { type: 'tool_use', id: 'toolu_1', name: 'click', input: { ref: 1 } }];
    const { system, messages } = toAnthropicMessages([
      { role: 'system', content: 'You are WebHand.' },
      { role: 'user', content: 'Click it', images: ['iVBORw0KGgo'] },
      { role: 'assistant', content: '', toolCalls: [{ id: 'toolu_1', name: 'click', arguments: { ref: 1 } }], raw: { provider: 'anthropic', content: raw } },
      { role: 'tool', content: 'Clicked.', toolName: 'click', toolCallId: 'toolu_1', images: ['/9j/abc'] },
      { role: 'user', content: 'Now done?' },
    ]);
    expect(system).toBe('You are WebHand.');
    expect(messages[0]).toEqual({ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo' } }, { type: 'text', text: 'Click it' }] });
    expect(messages[1]).toEqual({ role: 'assistant', content: raw });
    expect(messages[2]?.role).toBe('user');
    const blocks = messages[2]?.content as { type: string }[];
    expect(blocks.map((b) => b.type)).toEqual(['tool_result', 'text']);
    expect(blocks[0]).toMatchObject({ tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'Clicked.' }, { type: 'image', source: { media_type: 'image/jpeg' } }] });
    expect(messages).toHaveLength(3);
  });
  it('a call written as text gets a text result; a trimmed result gets a placeholder', () => {
    const { messages } = toAnthropicMessages([
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '```json {"tool":"click"}```' },
      { role: 'tool', content: 'ok', toolName: 'click', toolCallId: 'fb-1-0' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'toolu_9', name: 'scroll', arguments: {} }] },
      { role: 'user', content: 'continue' },
    ]);
    expect(JSON.stringify(messages[2])).toContain('Result of click:');
    const last = messages[4]?.content as { type: string; tool_use_id?: string }[];
    expect(last[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_9' });
  });
});

describe('Claude: a streamed turn against a simulated Messages API', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends tools, adaptive thinking, effort, fallbacks and caching; parses thinking, text and tool calls', async () => {
    const bodies: Record<string, unknown>[] = [];
    const headers: Record<string, string>[] = [];
    const sse = (events: object[]) =>
      events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url instanceof Request ? url.url : url);
      headers.push(Object.fromEntries(new Headers(url instanceof Request ? url.headers : init?.headers).entries()));
      if (u.includes('/v1/models/')) return new Response(JSON.stringify(modelInfo()), { headers: { 'content-type': 'application/json' } });
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      const body = sse([
        { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-test', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 0, cache_read_input_tokens: 50 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Find the button.' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Clicking Save.' } },
        { type: 'content_block_stop', index: 1 },
        { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'click', input: {} } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"ref": 12}' } },
        { type: 'content_block_stop', index: 2 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } },
        { type: 'message_stop' },
      ]);
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    });

    const p = new AnthropicProvider({ type: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-test', preset: 'anthropic' });
    const chunks: ChatChunk[] = [];
    for await (const c of p.chat({
      model: 'claude-test',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'save it' },
      ],
      temperature: 0.2,
      numCtx: 65536,
      signal: new AbortController().signal,
      tools: [{ name: 'click', description: 'Click', parameters: { type: 'object', properties: { ref: { type: 'integer' } }, required: ['ref'] } }],
      think: 'high',
    })) {
      chunks.push(c);
    }

    const body = bodies[0]!;
    expect(body).toMatchObject({
      model: 'claude-test',
      max_tokens: 64000,
      system: 'sys',
      stream: true,
      cache_control: { type: 'ephemeral' },
      thinking: { type: 'adaptive', display: 'summarized', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
      output_config: { effort: 'high' },
      fallbacks: 'default',
      tools: [{ name: 'click', eager_input_streaming: true, input_schema: { type: 'object' } }],
    });
    expect(body).not.toHaveProperty('temperature');
    const sent = headers.at(-1)!;
    expect(sent.authorization).toBe('Bearer sk-test');
    expect(sent['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(sent['anthropic-beta']).toContain('thinking-binding-controls-2026-08-01');

    expect(chunks.filter((c) => c.type === 'thinking').map((c) => (c as { text: string }).text).join('')).toBe('Find the button.');
    expect(chunks.filter((c) => c.type === 'content').map((c) => (c as { text: string }).text).join('')).toBe('Clicking Save.');
    expect(chunks.find((c) => c.type === 'tool_call')).toEqual({ type: 'tool_call', call: { id: 'toolu_1', name: 'click', arguments: { ref: 12 } } });
    const raw = chunks.find((c) => c.type === 'raw') as { raw: { content: { type: string; signature?: string }[] } };
    expect(raw.raw.content[0]).toMatchObject({ type: 'thinking', signature: 'sig' });
    expect(chunks.at(-1)).toMatchObject({ type: 'done', stats: { promptTokens: 150, completionTokens: 20 } });
  });

  it('turns a bad key into an actionable error', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } }));
    const p = new AnthropicProvider({ type: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'bad', preset: 'anthropic' });
    await expect(p.listModels()).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  });
});
