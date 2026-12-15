// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { autoNumCtx } from '../../src/agent/autoContext';
import { CHARS_PER_TOKEN, estimateRequest, estimateTokens, fitToBudget, pageCharsFor, replyTokens, SNAPSHOT_MAX_CHARS } from '../../src/agent/contextBudget';
import { toTextCalls } from '../../src/agent/fallbackParser';
import { checkInvoice, LOOP_CODE, loopPage, loopTarget, runModelTest, type CheckId, type TestDeps } from '../../src/agent/modelTest';
import { describeChange } from '../../src/agent/verify';
import { RefRegistry } from '../../src/content/refs';
import { snapshotTree } from '../../src/content/snapshot';
import { createProvider } from '../../src/providers';
import { httpError } from '../../src/providers/http';
import { kvBytesPerToken, parseRunner, parseToolCall } from '../../src/providers/ollama';
import type { ChatChunk, ChatMessage, ChatRequest, Provider } from '../../src/providers/types';
import { isCommunityModel } from '../../src/shared/modelTests';
import { withDefaults, type ProviderConfig } from '../../src/shared/settings';

const OLLAMA: ProviderConfig = { type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '' };
const CUT = 'llama-server returned invalid tool call arguments for "navigate": unexpected end of JSON input';

describe('bad tool calls are told apart from other errors', () => {
  it('the HTTP 500 from a cut-off call; other 500s stay plain errors', () => {
    expect(httpError(OLLAMA, 500, JSON.stringify({ error: CUT })).code).toBe('BAD_TOOL_CALL');
    expect(httpError(OLLAMA, 500, '{"error":"out of memory"}').code).toBe('HTTP_ERROR');
    expect(httpError(OLLAMA, 400, '{"error":"invalid json in request"}').code).toBe('HTTP_ERROR');
  });
  it('arguments that are broken JSON are an error, not an empty call', () => {
    expect(() => parseToolCall({ function: { name: 'navigate', arguments: '{"url": "https://exa' } }, 1)).toThrow(/cut off/);
    expect(parseToolCall({ function: { name: 'tabs_list', arguments: '' } }, 1)?.arguments).toEqual({});
  });
  it('every model error names the estimate, num_ctx, model and runner', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.endsWith('/api/ps') ? Response.json({ models: [{ model: 'm:1', context_length: 16384, runner: 'llamacpp' }] }) : new Response('{"error":"out of memory"}', { status: 500 }))));
    const p = createProvider(OLLAMA);
    await p.loaded?.('m:1');
    const run = async () => {
      for await (const _ of p.chat({ model: 'm:1', messages: [{ role: 'user', content: 'x'.repeat(3000) }], temperature: 0, numCtx: 16384, numPredict: 4096, signal: new AbortController().signal }));
    };
    await expect(run()).rejects.toMatchObject({ detail: 'HTTP 500: out of memory\nprompt ~1,006 tokens (estimate) · reply up to 4,096 · num_ctx 16,384 · model m:1 · runner llama' });
    vi.unstubAllGlobals();
  });
});

describe('budget', () => {
  const big = (n: number) => 'x'.repeat(n);
  const step = (i: number, size: number): ChatMessage[] => [
    { role: 'assistant', content: '', toolCalls: [{ id: `c${i}`, name: 'click', arguments: { ref: i } }] },
    { role: 'tool', toolName: 'click', toolCallId: `c${i}`, content: big(size) },
  ];
  it('reserves 4096 tokens for the reply, more for thinking, never over a quarter of the window', () => {
    expect(replyTokens(false, 65536)).toBe(4096);
    expect(replyTokens('low', 65536)).toBe(8192);
    expect(replyTokens('max', 65536)).toBe(16384);
    expect(replyTokens('max', 16384)).toBe(4096);
  });
  it('counts tool definitions', () => {
    const tool = { name: 't', description: big(3000), parameters: { type: 'object' as const, properties: {} } };
    expect(estimateRequest([], [tool])).toBeGreaterThan(1000);
  });
  it('a long task always fits, keeps the request and the newest steps, and says what was dropped', () => {
    const msgs: ChatMessage[] = [{ role: 'system', content: big(3000) }, { role: 'user', content: 'old' }, { role: 'assistant', content: 'old' }, { role: 'user', content: 'User request: create the invoice' }, ...Array.from({ length: 200 }, (_, i) => step(i, 900)).flat()];
    const r = fitToBudget(msgs, 16384, new Map(), { reserve: 4096, overhead: 6000, requestIndex: 3 });
    expect(estimateTokens(r.messages)).toBeLessThanOrEqual(16384 - 4096 - 6000);
    expect(r.messages[1]?.content).toMatch(/^User request: create the invoice\n\n\[Earlier steps .*click \{"ref":\d+\}/s);
    expect(r.messages.at(-1)).toBe(msgs.at(-1));
    expect(r.messages[2]?.role).toBe('assistant'); // steps are dropped whole
  });
  it('the request survives later user messages (nudges, JSON-mode results)', () => {
    const msgs: ChatMessage[] = [{ role: 'system', content: 's' }, { role: 'user', content: 'User request: the task' }, { role: 'assistant', content: big(9000) }, { role: 'user', content: 'nudge' }];
    const r = fitToBudget(msgs, 3000, new Map(), { reserve: 1024, requestIndex: 1 });
    expect(r.messages[1]?.content).toContain('User request: the task');
    expect(estimateTokens(r.messages)).toBeLessThanOrEqual(3000 - 1024);
  });
  it('one oversized page is cut from the middle, keeping the request at its end', () => {
    const r = fitToBudget([{ role: 'system', content: 's' }, { role: 'user', content: `${big(60000)}\n\nUser request: go` }], 8192, new Map(), { reserve: 2048 });
    expect(estimateTokens(r.messages)).toBeLessThanOrEqual(8192 - 2048);
    expect(r.messages[1]?.content).toMatch(/characters left out .*User request: go$/s);
  });
  it('hard trims old results even when everything fits', () => {
    const msgs: ChatMessage[] = [{ role: 'system', content: 's' }, { role: 'user', content: 'go' }, ...step(1, 900), ...step(2, 900)];
    expect(fitToBudget(msgs, 65536, new Map(), { hard: true }).compactedToolResults).toBe(1);
  });
  it('a snapshot never exceeds about 6K tokens', () => {
    expect(pageCharsFor(1_000_000, 200_000)).toBe(SNAPSHOT_MAX_CHARS);
    expect(SNAPSHOT_MAX_CHARS / CHARS_PER_TOKEN).toBe(6000);
  });
});

describe('Auto num_ctx', () => {
  const GB = 1024 ** 3;
  it('is the smallest of the model maximum, 65536 and what fits in memory', () => {
    expect(autoNumCtx({ modelMax: 1_048_576 })).toBe(65536);
    expect(autoNumCtx({ modelMax: 8192 })).toBe(8192);
    expect(autoNumCtx({ modelMax: 1_048_576, sizeBytes: 5 * GB, kvBytesPerToken: 131072, memoryBytes: 16 * GB })).toBe(57344);
    expect(autoNumCtx({ modelMax: 1_048_576, sizeBytes: 15 * GB, kvBytesPerToken: 131072, memoryBytes: 16 * GB })).toBe(16384);
  });
  it('a window that is already loaded fits; an unknown model stays at the old default', () => {
    expect(autoNumCtx({ modelMax: 1_048_576, sizeBytes: 15 * GB, kvBytesPerToken: 131072, memoryBytes: 16 * GB, loaded: 65536 })).toBe(65536);
    expect(autoNumCtx({})).toBe(16384);
  });
  it('reads the cache size from the model, counting only full-attention layers', () => {
    const info = { 'general.block_count': 1, 'q.block_count': 41, 'q.attention.head_count': 16, 'q.attention.head_count_kv': 2, 'q.attention.key_length': 256, 'q.attention.value_length': 256 };
    expect(kvBytesPerToken(info)).toBe(41 * 2 * 512 * 2);
    expect(kvBytesPerToken({ ...info, 'q.full_attention_interval': 4 })).toBe(11 * 2 * 512 * 2);
    expect(kvBytesPerToken({ 'q.block_count': 40 })).toBeUndefined();
  });
  it('old settings: a chosen size stays, the old default becomes Auto', () => {
    expect(withDefaults(undefined).numCtxAuto).toBe(true);
    expect(withDefaults({ numCtx: 16384 }).numCtxAuto).toBe(true);
    expect(withDefaults({ numCtx: 65536 })).toMatchObject({ numCtxAuto: false, numCtx: 65536 });
    expect(withDefaults({ numCtx: 16384, numCtxAuto: false }).numCtxAuto).toBe(false);
  });
});

describe('cheaper page results', () => {
  let refs: RefRegistry;
  beforeEach(() => {
    refs = new RefRegistry();
  });
  const geo = {
    rect: (el: Element) => {
      const y = el.closest('[data-y]')?.getAttribute('data-y');
      return y == null ? null : { x: 0, y: Number(y), width: 100, height: 20 };
    },
    viewport: { width: 1280, height: 800 },
  };
  const compact = (html: string, maxChars = 18_000) => {
    document.body.innerHTML = html;
    return snapshotTree(document, { filter: 'all', maxChars, compact: true }, refs, geo);
  };
  const table = (n: number, y: (i: number) => number) => `<table aria-label="Invoices">${Array.from({ length: n }, (_, i) => `<tr data-y="${y(i)}"><td>INV-${i}</td><td>Paid</td></tr>`).join('')}</table>`;

  it('a new document is reported without a line-by-line diff', () => {
    const st = (pageId: string) => ({ url: `https://x.test/${pageId}`, title: pageId, focused: '', pageId, scroll: '0' });
    const c = describeChange({ state: st('a'), outline: '[1] button "Old"' }, { state: st('b'), outline: '[2] button "New"' });
    expect(c).toEqual({ changed: true, text: 'Navigated to https://x.test/b ("b").' });
  });
  it('long tables keep the first rows and the rows in view, and say how to get the rest', () => {
    const r = compact(table(60, (i) => (i >= 30 && i < 34 ? 100 : 5000)));
    expect(r.text).toContain('INV-4 |');
    expect(r.text).not.toContain('INV-5 |');
    expect(r.text).toContain('INV-31 |');
    expect(r.text).toMatch(/… 25 more rows \(extract_table ref 1 /);
    expect(r.text).toMatch(/… 26 more rows/);
    expect(r.full).toContain('INV-59 |'); // the before/after comparison still sees every row
  });
  it('short tables are left alone', () => {
    expect(compact(table(12, () => 5000)).text).not.toContain('more rows');
  });
  it('big pages: each off-screen section becomes one line that keeps its fields', () => {
    const links = Array.from({ length: 150 }, (_, i) => `<a href="/${i}">A fairly long footer link number ${i}</a>`).join('');
    const r = compact(`<h1 data-y="10">Top</h1><p data-y="20">Visible text</p><form aria-label="Billing" data-y="3000"><label for="vat">VAT number</label><input id="vat">${links}</form>`);
    expect(r.text.split('\n')).toHaveLength(3);
    expect(r.text).toContain('Visible text');
    expect(r.text).toMatch(/form "Billing" \(offscreen section: 150 links, 1 textbox, including \[\d+\] textbox "VAT number"/);
  });
  it('small pages keep off-screen elements', () => {
    expect(compact('<button data-y="10">Here</button>' + '<button data-y="3000">Far</button>'.repeat(6)).text.match(/Far/g)).toHaveLength(6);
  });
});

it('native tool history can be replayed as JSON text', () => {
  expect(toTextCalls([{ role: 'assistant', content: 'Going.', toolCalls: [{ id: 'a', name: 'navigate', arguments: { url: 'x' } }] }, { role: 'tool', toolName: 'navigate', toolCallId: 'a', content: 'ok' }])).toEqual([
    { role: 'assistant', content: 'Going.\n```json\n{"tool":"navigate","args":{"url":"x"}}\n```' },
    { role: 'user', content: 'Result of navigate:\nok' },
  ]);
});

it('community models and runners are recognized', () => {
  expect(['hf.co/someone/Qwen4-GGUF:Q4', 'huihui/qwen-abliterated:8b', 'x-Uncensored:7b'].every(isCommunityModel)).toBe(true);
  expect(isCommunityModel('qwen4:35b-a3b-nvfp4')).toBe(false);
  expect([parseRunner('mlx'), parseRunner('llamacpp'), parseRunner(undefined, 'gguf'), parseRunner(undefined, 'safetensors')]).toEqual(['mlx', 'llama', 'llama', undefined]);
});

describe('model test', () => {
  const run = async (reply: (req: ChatRequest) => ChatChunk[], o: Partial<TestDeps> = {}) => {
    const provider = {
      config: OLLAMA,
      async *chat(req: ChatRequest) {
        yield* reply(req);
        yield { type: 'done', stats: { completionTokens: 50, tokensPerSecond: 25 } } as ChatChunk;
      },
      loaded: async () => ({ contextLength: 65536, runner: 'mlx' }),
    } as unknown as Provider;
    const got: Partial<Record<CheckId, string>> = {};
    const r = await runModelTest({ provider, model: 'm', info: { id: 'm' }, numCtx: 65536, vision: true, agentTools: [], image: async () => 'img', signal: new AbortController().signal, onCheck: (id, s, detail) => void (got[id] = `${s}: ${detail ?? ''}`), ...o });
    return { got, r };
  };
  const call = (name: string, args: Record<string, unknown>): ChatChunk[] => [{ type: 'tool_call', call: { id: 'c', name, arguments: args } }];
  const good = (req: ChatRequest): ChatChunk[] => {
    const tool = req.tools?.[0]?.name;
    const last = req.messages.at(-1);
    if (last?.images) return [{ type: 'content', text: 'A blue triangle and the number 4827.' }];
    if (tool === 'create_invoice') return call(tool, { customer: { name: 'Mona Adel', email: 'mona@example.com' }, items: [{ name: 'Desk', quantity: 1, price: 250 }, { name: 'Chair', quantity: 4, price: 80 }] });
    if (tool === 'click') {
      const ref = /\[(\d+)\] button "Continue"/.exec(last?.content ?? '')?.[1];
      return ref ? call('click', { ref: Number(ref) }) : [{ type: 'content', text: `The code is ${LOOP_CODE}.` }];
    }
    return call('navigate', { url: 'https://example.com/search?q=blue+shoes&page=2' });
  };
  it('a capable model passes all five, with its speed', async () => {
    const { got, r } = await run(good);
    expect(Object.values(got).map((v) => v.split(':')[0])).toEqual(['pass', 'pass', 'pass', 'pass', 'pass']);
    expect(got.context).toContain('65,536 tokens, mlx runner');
    expect(r.tokensPerSecond).toBeCloseTo(25);
  });
  it('a failing check says why and does not stop the others', async () => {
    let turns = 0;
    const { got } = await run((req) => {
      if (req.tools?.[0]?.name === 'click' && ++turns === 4) throw new Error(CUT);
      return good(req);
    }, { numCtx: 131072, vision: false });
    expect(got.loop).toMatch(/^fail: Step 4 of 10: .*unexpected end of JSON/);
    expect(got.image).toMatch(/^skip/);
    expect(got.context).toMatch(/^fail: 65,536 tokens loaded, but 131,072 were asked for/);
    expect(got.nested).toMatch(/^pass/);
  });
  it('the fixture has one right button per step, with no repeated refs on a page', () => {
    for (let s = 1; s <= 10; s++) {
      const refs = [...loopPage(s).matchAll(/\[(\d+)\]/g)].map((m) => m[1]);
      expect(new Set(refs).size).toBe(refs.length);
      expect(loopPage(s)).toContain(`[${loopTarget(s)}] button "Continue"`);
    }
    expect(checkInvoice({ customer: '{"name":"x"}', items: [] })).toBe('customer is not an object');
  });
});
