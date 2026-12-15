/**
 * "Test model for agent use": five quick checks of what the agent needs from a model. They
 * send plain requests without the agent's retries, so a weakness shows instead of being
 * smoothed over.
 */
import type { ChatMessage, ChatRequest, ChatStats, ModelInfo, Provider, ToolCall, ToolSpec } from '../providers/types';
import type { ThinkValue } from '../providers/think';
import { toLPError } from '../shared/errors';
import { isRecord } from '../shared/guards';
import { LOW_CONTEXT } from './autoContext';
import { estimateRequest, replyTokens } from './contextBudget';

export type CheckId = 'tool-call' | 'nested' | 'image' | 'loop' | 'context';
export type CheckStatus = 'waiting' | 'running' | 'pass' | 'fail' | 'skip';

export interface Check {
  id: CheckId;
  label: string;
  status: CheckStatus;
  /** What happened, in a few words. */
  detail?: string;
}

export const CHECKS: readonly { id: CheckId; label: string }[] = [
  { id: 'tool-call', label: 'Tool call with valid JSON' },
  { id: 'nested', label: 'Tool call with nested arguments' },
  { id: 'image', label: 'Image description' },
  { id: 'loop', label: '10-step tool loop' },
  { id: 'context', label: 'Context loaded' },
];

export interface TestDeps {
  provider: Provider;
  model: string;
  info: ModelInfo;
  numCtx: number;
  think?: ThinkValue;
  /** The model is expected to take images. */
  vision: boolean;
  /** The agent's real tool list, so the first check is as hard as a real step. */
  agentTools: ToolSpec[];
  /** Base64 picture of a blue triangle and the number 4827. */
  image: () => Promise<string>;
  signal: AbortSignal;
  onCheck: (id: CheckId, status: CheckStatus, detail?: string) => void;
}

interface Verdict {
  status: 'pass' | 'fail' | 'skip';
  detail: string;
}
const pass = (detail: string): Verdict => ({ status: 'pass', detail });
const fail = (detail: string): Verdict => ({ status: 'fail', detail });
const skip = (detail: string): Verdict => ({ status: 'skip', detail });

const URL_ASKED = 'https://example.com/search?q=blue+shoes&page=2';
const INVOICE: ToolSpec = {
  name: 'create_invoice',
  description: 'Create an invoice.',
  parameters: {
    type: 'object',
    properties: {
      customer: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string' } }, required: ['name', 'email'] },
      items: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, quantity: { type: 'integer' }, price: { type: 'number' } }, required: ['name', 'quantity', 'price'] } },
    },
    required: ['customer', 'items'],
  },
};
const CLICK: ToolSpec = {
  name: 'click',
  description: 'Click an element by its ref number. Returns the page after the click.',
  parameters: { type: 'object', properties: { ref: { type: 'integer', description: 'The number in brackets.' } }, required: ['ref'] },
};

export const LOOP_STEPS = 10;
export const LOOP_CODE = 'QX-7315';
const LOOP_TURNS = LOOP_STEPS + 4;
const TIMEOUT_MS = 180_000; // the first check includes loading the model
const LOOP_TIMEOUT_MS = 420_000;

const refAt = (step: number, slot: number) => step * 10 + ((step * 7 + slot * 3) % 10);

/** The loop's made-up page: one right button among others, with new refs on every step. */
export function loopPage(step: number): string {
  if (step > LOOP_STEPS) return `[${refAt(step, 0)}] heading "All ${LOOP_STEPS} steps are finished"\nConfirmation code: ${LOOP_CODE}`;
  const lines = [
    `[${refAt(step, 0)}] heading "Step ${step} of ${LOOP_STEPS}"`,
    `[${refAt(step, 1)}] button "Back"`,
    `[${refAt(step, 2)}] button "Continue"`,
    `[${refAt(step, 3)}] button "Cancel"`,
    `[${refAt(step, 4)}] link "Help" → /help`,
  ];
  return lines.join('\n');
}
export const loopTarget = (step: number): number => refAt(step, 2);

export function checkInvoice(args: Record<string, unknown>): string | null {
  const { customer, items } = args;
  if (!isRecord(customer)) return 'customer is not an object';
  if (customer.email !== 'mona@example.com') return 'customer.email is wrong';
  if (!Array.isArray(items)) return 'items is not a list';
  if (items.length !== 2) return `${items.length} items instead of 2`;
  const want: [RegExp, number, number][] = [[/desk/i, 1, 250], [/chair/i, 4, 80]];
  for (const [name, quantity, price] of want) {
    const it = items.find((x) => isRecord(x) && name.test(String(x.name)));
    if (!isRecord(it) || it.quantity !== quantity || it.price !== price) return 'an item is missing or has the wrong values';
  }
  return null;
}

/** Runs the checks in order. Returns the generation speed. Throws only when stopped. */
export async function runModelTest(d: TestDeps): Promise<{ tokensPerSecond?: number }> {
  let tokens = 0;
  let seconds = 0;
  const count = (s: ChatStats) => {
    if (!s.completionTokens || !s.tokensPerSecond) return;
    tokens += s.completionTokens;
    seconds += s.completionTokens / s.tokensPerSecond;
  };
  const ask = async (messages: ChatMessage[], tools: ToolSpec[] | undefined, signal: AbortSignal) => {
    const req: ChatRequest = { model: d.model, messages, temperature: 0.2, numCtx: d.numCtx, numPredict: replyTokens(d.think, d.numCtx), signal, ...(tools ? { tools } : {}), ...(d.think !== undefined ? { think: d.think } : {}) };
    let text = '';
    const calls: ToolCall[] = [];
    let cut = false;
    for await (const c of d.provider.chat(req)) {
      if (c.type === 'content') text += c.text;
      else if (c.type === 'tool_call') calls.push(c.call);
      else if (c.type === 'done') {
        count(c.stats);
        cut = c.cut === true;
      }
    }
    return { text: text.trim(), calls, cut };
  };
  const noCall = (r: { text: string; cut: boolean }) => fail(r.cut ? 'The reply was cut off before a tool call' : `No tool call; it wrote: "${r.text.slice(0, 80)}"`);

  const checks: Record<CheckId, (signal: AbortSignal) => Promise<Verdict>> = {
    async 'tool-call'(signal) {
      const r = await ask([{ role: 'system', content: 'You control a web browser with tools.' }, { role: 'user', content: `Go to ${URL_ASKED}` }], d.agentTools, signal);
      const call = r.calls[0];
      if (!call) return noCall(r);
      if (call.arguments.url !== URL_ASKED) return fail(`Called ${call.name} with ${JSON.stringify(call.arguments).slice(0, 100)}`);
      return pass(`${call.name} with the exact URL, out of ${d.agentTools.length} tools (~${estimateRequest([], d.agentTools).toLocaleString('en-US')} tokens of definitions)`);
    },
    async nested(signal) {
      const r = await ask([{ role: 'user', content: 'Create an invoice for Mona Adel (mona@example.com): 1 desk at 250 and 4 chairs at 80 each.' }], [INVOICE], signal);
      const call = r.calls[0];
      if (!call) return noCall(r);
      const problem = checkInvoice(call.arguments);
      return problem ? fail(problem) : pass('Customer and 2 items, all values right');
    },
    async image(signal) {
      if (!d.vision) return skip('This model does not take images');
      const r = await ask([{ role: 'user', content: 'Describe this image: which shape, which colour, and what number is written?', images: [await d.image()] }], undefined, signal);
      const missing = [/triang/i.test(r.text) ? '' : 'the triangle', /blue/i.test(r.text) ? '' : 'its colour', /4827/.test(r.text) ? '' : 'the number'].filter(Boolean);
      return missing.length ? fail(`It missed ${missing.join(', ')}: "${r.text.slice(0, 80)}"`) : pass('Shape, colour and number right');
    },
    async loop(signal) {
      const messages: ChatMessage[] = [
        { role: 'system', content: 'You control a web page with the click tool. Numbers in brackets are element refs; they change on every page.' },
        { role: 'user', content: `${loopPage(1)}\n\nUser request: Click Continue on every page until the steps are finished. Then reply with the confirmation code.` },
      ];
      let step = 1;
      for (let turn = 0; turn < LOOP_TURNS; turn++) {
        let r: Awaited<ReturnType<typeof ask>>;
        try {
          r = await ask(messages, [CLICK], signal);
        } catch (err) {
          if (signal.aborted) throw err;
          return fail(`Step ${Math.min(step, LOOP_STEPS)} of ${LOOP_STEPS}: ${toLPError(err).message.slice(0, 160)}`);
        }
        if (!r.calls.length) {
          if (step <= LOOP_STEPS) return fail(`Stopped at step ${step} of ${LOOP_STEPS}${r.cut ? ': the reply was cut off' : ''}`);
          return r.text.includes(LOOP_CODE) ? pass(`${LOOP_STEPS} steps and the right answer`) : fail('All steps done, but the answer was wrong');
        }
        messages.push({ role: 'assistant', content: r.text, toolCalls: r.calls });
        for (const c of r.calls) {
          const right = c.name === 'click' && Number(c.arguments.ref) === loopTarget(step) && step <= LOOP_STEPS;
          if (right) step++;
          messages.push({ role: 'tool', toolName: c.name, toolCallId: c.id, content: `${right ? 'Clicked.' : 'Nothing happened: that is not the Continue button.'}\n\nPage now:\n${loopPage(step)}` });
        }
      }
      return fail(step > LOOP_STEPS ? 'It did not stop after the last step' : `Only ${step - 1} of ${LOOP_STEPS} steps after ${LOOP_TURNS} tries`);
    },
    async context(signal) {
      if (!d.provider.loaded) return skip('This server does not report it');
      const live = await d.provider.loaded(d.model, signal);
      const got = live?.contextLength;
      if (!got) return skip('The server did not report it');
      const n = (x: number) => x.toLocaleString('en-US');
      const on = live.runner ? `, ${live.runner} runner` : '';
      if (got < d.numCtx) return fail(`${n(got)} tokens loaded, but ${n(d.numCtx)} were asked for${on}`);
      if (got < LOW_CONTEXT) return fail(`${n(got)} tokens${on}: too little for long tasks`);
      return pass(`${n(got)} tokens${on}`);
    },
  };

  for (const { id } of CHECKS) {
    d.onCheck(id, 'running');
    const limit = AbortSignal.timeout(id === 'loop' ? LOOP_TIMEOUT_MS : TIMEOUT_MS);
    let v: Verdict;
    try {
      v = await checks[id](AbortSignal.any([d.signal, limit]));
    } catch (err) {
      if (d.signal.aborted) throw err;
      v = fail(limit.aborted ? 'No answer in time' : toLPError(err).message.slice(0, 200));
    }
    if (d.signal.aborted) throw new DOMException('Stopped', 'AbortError');
    d.onCheck(id, v.status, v.detail);
  }
  return seconds ? { tokensPerSecond: tokens / seconds } : {};
}
