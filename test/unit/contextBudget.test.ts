import { describe, expect, it } from 'vitest';
import { effectiveContext, estimateTokens, fitToBudget, pageCharsFor, requestNumCtx } from '../../src/agent/contextBudget';
import type { ChatMessage } from '../../src/providers/types';

describe('effectiveContext', () => {
  it('takes the smallest of setting, model max and loaded context', () => {
    // qwen4 on the user's machine: model max 1M, MLX loaded 65536, setting 16384.
    expect(effectiveContext({ setting: 16384, modelMax: 1_048_576, loaded: 65_536 })).toEqual({ tokens: 16384, source: 'setting' });
    expect(effectiveContext({ setting: 131072, modelMax: 1_048_576, loaded: 65_536 })).toEqual({ tokens: 65_536, source: 'loaded' });
    expect(effectiveContext({ setting: 32768, modelMax: 8192, loaded: 32768 })).toEqual({ tokens: 8192, source: 'model' });
  });
  it('ignores unknown, zero or nonsense values (brand-new or non-Ollama models)', () => {
    expect(effectiveContext({ setting: 16384 })).toEqual({ tokens: 16384, source: 'setting' });
    expect(effectiveContext({ setting: 16384, modelMax: 0, loaded: Number.NaN })).toEqual({ tokens: 16384, source: 'setting' });
  });
  it('never requests more num_ctx than the model supports', () => {
    expect(requestNumCtx({ setting: 16384, modelMax: 8192 })).toBe(8192);
    expect(requestNumCtx({ setting: 16384 })).toBe(16384);
  });
  it('scales the page outline cap to the window', () => {
    expect(pageCharsFor(16384, 8000)).toBe(8000);
    expect(pageCharsFor(4096, 8000)).toBe(4300);
    expect(pageCharsFor(1000, 8000)).toBe(1050);
    expect(pageCharsFor(500, 8000)).toBe(1000); // floor
  });
});

describe('fitToBudget', () => {
  const big = (n: number) => 'x'.repeat(n);
  const sys: ChatMessage = { role: 'system', content: big(300) };

  it('leaves conversations that fit untouched', () => {
    const msgs: ChatMessage[] = [sys, { role: 'user', content: 'hi' }];
    expect(fitToBudget(msgs, 16384)).toEqual({ messages: msgs, compactedToolResults: 0, droppedMessages: 0 });
  });

  it('compacts older tool results to summaries first, keeping the newest result', () => {
    const msgs: ChatMessage[] = [
      sys,
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'read_page', arguments: {} }] },
      { role: 'tool', content: big(9000), toolName: 'read_page', toolCallId: 'a' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'b', name: 'get_text', arguments: {} }] },
      { role: 'tool', content: big(3000), toolName: 'get_text', toolCallId: 'b' },
    ];
    const r = fitToBudget(msgs, 4096, new Map([['a', 'Read 120 elements of Example.']]));
    expect(r.compactedToolResults).toBe(1);
    expect(r.droppedMessages).toBe(0);
    expect(r.messages[3]?.content).toBe('[Earlier result, compacted] Read 120 elements of Example.');
    expect(r.messages[5]?.content).toHaveLength(3000);
  });

  it('then drops the oldest history turns, never the system prompt or the current request', () => {
    const msgs: ChatMessage[] = [
      sys,
      { role: 'user', content: big(4000) },
      { role: 'assistant', content: big(4000) },
      { role: 'user', content: big(500) },
      { role: 'assistant', content: big(500) },
      { role: 'user', content: 'current question' },
    ];
    const r = fitToBudget(msgs, 2048);
    expect(r.messages[0]).toBe(sys);
    expect(r.messages.at(-1)?.content).toBe('current question');
    expect(r.messages[1]?.role).toBe('user');
    expect(r.droppedMessages).toBe(2);
    expect(estimateTokens(r.messages)).toBeLessThanOrEqual(2048 - 1024);
  });

  it('counts images and keeps only the newest ones under pressure', () => {
    const msgs: ChatMessage[] = [sys, { role: 'user', content: 'a', images: ['i1'] }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'b', images: ['i2'] }];
    expect(estimateTokens(msgs)).toBeGreaterThan(3000);
    const r = fitToBudget(msgs, 4096);
    expect(r.messages.find((m) => m.content === 'a')?.images).toBeUndefined();
    expect(r.messages.at(-1)?.images).toEqual(['i2']);
  });
});
