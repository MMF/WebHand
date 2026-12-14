import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaProvider } from '../../src/providers/ollama';
import { parseThinking, resolveThink, thinkOptions } from '../../src/providers/think';
import type { ModelInfo } from '../../src/providers/types';
import { collect, streamOf } from './helpers';

// Exactly what qwen4:35b-a3b-nvfp4 reports on Ollama 0.40.21 (/api/show).
const QWEN4_SHOW = { values: [false, 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' };
const qwen4: ModelInfo = { id: 'qwen4:35b-a3b-nvfp4', capabilities: ['completion', 'vision', 'tools', 'thinking'], thinking: parseThinking(QWEN4_SHOW) };

afterEach(() => vi.unstubAllGlobals());

describe('parseThinking', () => {
  it('reads thinking.values with string levels and false', () => {
    expect(parseThinking(QWEN4_SHOW)).toEqual({ values: [false, 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' });
  });
  it('drops values it does not know instead of guessing', () => {
    expect(parseThinking({ values: [false, 'low', 'turbo', 7], default: 'turbo' })).toEqual({ values: [false, 'low'], default: undefined });
  });
  it('returns undefined for missing / malformed blocks', () => {
    expect(parseThinking(undefined)).toBeUndefined();
    expect(parseThinking({ values: 'high' })).toBeUndefined();
    expect(parseThinking({ values: [] })).toBeUndefined();
  });
});

describe('resolveThink', () => {
  it('defaults to "low" for qwen4 (settings default), overriding the model default "high"', () => {
    expect(resolveThink(qwen4, 'low')).toBe('low');
  });
  it('accepts every level the model lists, including xhigh, max and false', () => {
    for (const v of [false, 'low', 'medium', 'high', 'xhigh', 'max'] as const) expect(resolveThink(qwen4, v)).toBe(v);
  });
  it('snaps an unsupported level to the nearest supported one (cheaper on ties)', () => {
    const m: ModelInfo = { id: 'x', thinking: { values: ['low', 'high'], default: 'high' } };
    expect(resolveThink(m, 'medium')).toBe('low');
    expect(resolveThink(m, 'max')).toBe('high');
  });
  it('uses the model default when "off" is not allowed (always-thinking models)', () => {
    const m: ModelInfo = { id: 'x', thinking: { values: ['low', 'medium', 'high'], default: 'medium' } };
    expect(resolveThink(m, false)).toBe('medium');
  });
  it('maps levels to true for on/off-only thinking models (older Ollama, no thinking block)', () => {
    const m: ModelInfo = { id: 'qwen3', capabilities: ['completion', 'tools', 'thinking'] };
    expect(resolveThink(m, 'low')).toBe(true);
    expect(resolveThink(m, false)).toBe(false);
  });
  it('omits think entirely for models that cannot think', () => {
    expect(resolveThink({ id: 'llama3', capabilities: ['completion', 'tools'] }, 'low')).toBeUndefined();
    expect(resolveThink(undefined, 'low')).toBeUndefined();
  });
});

describe('thinkOptions', () => {
  it('lists qwen4 levels in order for the selector', () => {
    expect(thinkOptions(qwen4)).toEqual([false, 'low', 'medium', 'high', 'xhigh', 'max']);
  });
  it('offers off/on for boolean thinking models and nothing for others', () => {
    expect(thinkOptions({ id: 'a', capabilities: ['thinking'] })).toEqual([false, true]);
    expect(thinkOptions({ id: 'b', capabilities: ['completion'] })).toEqual([]);
  });
});

describe('Ollama request', () => {
  const p = new OllamaProvider({ type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '' });
  const base = { model: 'qwen4:35b-a3b-nvfp4', messages: [{ role: 'user' as const, content: 'hi' }], temperature: 0.2, numCtx: 16384, signal: new AbortController().signal };
  const bodyOf = async (think: Parameters<typeof p.chat>[0]['think']) => {
    const fetch = vi.fn(async () => new Response(streamOf('{"message":{"content":"ok"},"done":true}\n')));
    vi.stubGlobal('fetch', fetch);
    await collect(p.chat({ ...base, think }));
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    return JSON.parse(init.body as string) as Record<string, unknown>;
  };

  it('sends string levels and false as-is', async () => {
    expect((await bodyOf('low')).think).toBe('low');
    expect((await bodyOf('max')).think).toBe('max');
    expect((await bodyOf(false)).think).toBe(false);
  });
  it('omits think when undefined', async () => {
    expect('think' in (await bodyOf(undefined))).toBe(false);
  });
  it('describeModel parses thinking.values from /api/show', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ capabilities: ['completion', 'vision', 'tools', 'thinking'], thinking: QWEN4_SHOW, details: {}, model_info: {} })));
    expect((await p.describeModel('qwen4:35b-a3b-nvfp4')).thinking).toEqual({ values: [false, 'low', 'medium', 'high', 'xhigh', 'max'], default: 'high' });
  });
});
