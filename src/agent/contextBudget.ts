import type { ThinkValue } from '../providers/think';
import type { ChatMessage, ToolSpec } from '../providers/types';

/**
 * Context limits come only from the server, never from model names, so new models work
 * unchanged. The effective window is the smallest known of:
 *  - the user's num_ctx setting,
 *  - the model's maximum (/api/show model_info.<arch>.context_length),
 *  - what Ollama actually loaded (/api/ps context_length). Runners may ignore num_ctx
 *    (e.g. MLX loading 65536 while we asked for 16384), or load less to fit memory.
 */
export interface ContextLimits {
  /** The num_ctx setting, or the value Auto chose. */
  setting: number;
  auto?: boolean;
  modelMax?: number;
  loaded?: number;
}

export type ContextSource = 'setting' | 'model' | 'loaded';

export function effectiveContext(l: ContextLimits): { tokens: number; source: ContextSource } {
  const candidates: [number | undefined, ContextSource][] = [
    [l.setting, 'setting'],
    [l.modelMax, 'model'],
    [l.loaded, 'loaded'],
  ];
  let best: { tokens: number; source: ContextSource } = { tokens: Math.max(1, l.setting), source: 'setting' };
  for (const [v, source] of candidates) {
    if (v !== undefined && Number.isFinite(v) && v > 0 && v < best.tokens) best = { tokens: Math.floor(v), source };
  }
  return best;
}

/** num_ctx to request: the user's setting, but never more than the model supports. */
export function requestNumCtx(l: ContextLimits): number {
  return l.modelMax && l.modelMax > 0 ? Math.min(l.setting, l.modelMax) : l.setting;
}

/**
 * Rough token estimate. Deliberately pessimistic (3 chars/token; page outlines are dense
 * with brackets and quotes) so we trim a little early rather than overflow.
 */
export const CHARS_PER_TOKEN = 3;
export const IMAGE_TOKENS = 1500;

export function estimateTokens(messages: ChatMessage[]): number {
  let chars = 0;
  let images = 0;
  for (const m of messages) {
    chars += m.content.length + 16;
    if (m.toolCalls) chars += JSON.stringify(m.toolCalls).length;
    images += m.images?.length ?? 0;
  }
  return Math.ceil(chars / CHARS_PER_TOKEN) + images * IMAGE_TOKENS;
}

/** The whole request: tool definitions take thousands of tokens too. */
export function estimateRequest(messages: ChatMessage[], tools?: readonly ToolSpec[]): number {
  return estimateTokens(messages) + (tools?.length ? Math.ceil(JSON.stringify(tools).length / CHARS_PER_TOKEN) : 0);
}

/**
 * Tokens to reserve for the reply, also sent as num_predict: 4096, more when the model
 * thinks first (thinking counts). Small windows give up at most a quarter.
 */
export function replyTokens(think: ThinkValue | undefined, window: number): number {
  const want = !think ? 4096 : think === 'high' || think === 'xhigh' || think === 'max' ? 16384 : 8192;
  return Math.min(want, Math.max(1024, Math.floor(window * 0.25)));
}

/** No page outline is longer than this (~6K tokens), however large the window. */
export const SNAPSHOT_MAX_CHARS = 6000 * CHARS_PER_TOKEN;

/** Room left for the reply (and thinking) when fitting the prompt. */
export const replyReserve = (budget: number): number => Math.max(1024, Math.floor(budget * 0.2));

/** Character cap for the auto page outline: at most ~35% of the window. */
export function pageCharsFor(budget: number, setting: number): number {
  return Math.max(1000, Math.min(setting, SNAPSHOT_MAX_CHARS, Math.floor(budget * 0.35 * CHARS_PER_TOKEN)));
}

export interface FitResult {
  messages: ChatMessage[];
  compactedToolResults: number;
  droppedMessages: number;
}

export interface FitOptions {
  /** Tokens kept free for the reply. */
  reserve?: number;
  /** Tokens sent besides the messages (tool definitions, notes). */
  overhead?: number;
  /** Index of the user's current request, which is never dropped. Default: the last user message. */
  requestIndex?: number;
  /** Trim even if it fits: half the room, and no old results or images. */
  hard?: boolean;
}

const isResult = (m: ChatMessage) => m.role === 'tool' || (m.role === 'user' && m.toolCallId !== undefined);

/** Shorten text from the middle: page text keeps its closing marker, a request keeps its ending. */
function cutMiddle(s: string, keep: number): string {
  const half = Math.floor(keep / 2);
  return `${s.slice(0, half)}\n… [${s.length - 2 * half} characters left out to fit the context window] …\n${s.slice(-half)}`;
}

/**
 * Make the conversation fit `budget - reserve - overhead` tokens:
 *  1. replace older tool results with their one-line summaries (newest stays full),
 *  2. drop older images (newest message with images keeps them),
 *  3. drop the oldest history turns, keeping the system prompt and the current request,
 *  4. drop the oldest steps of this task, leaving a list of what they did,
 *  5. shorten the longest messages.
 * `summaries` maps tool-call ids to short summaries.
 */
export function fitToBudget(input: ChatMessage[], budget: number, summaries: Map<string, string> = new Map(), opts: FitOptions = {}): FitResult {
  const room = Math.max(0, budget - (opts.reserve ?? replyReserve(budget)) - (opts.overhead ?? 0));
  const limit = opts.hard ? Math.floor(room / 2) : room;
  let messages = [...input];
  let compactedToolResults = 0;
  let droppedMessages = 0;
  const fits = () => estimateTokens(messages) <= limit;
  const result = (): FitResult => ({ messages, compactedToolResults, droppedMessages });
  if (!opts.hard && fits()) return result();

  const lastTool = messages.map(isResult).lastIndexOf(true);
  messages = messages.map((m, i) => {
    if (!isResult(m) || i === lastTool) return m;
    compactedToolResults++;
    const summary = (m.toolCallId && summaries.get(m.toolCallId)) || `${m.toolName ?? 'tool'} result omitted to save context.`;
    return { ...m, content: `[Earlier result, compacted] ${summary}`, images: undefined };
  });
  if (!opts.hard && fits()) return result();

  const lastImages = messages.map((m) => Boolean(m.images?.length)).lastIndexOf(true);
  messages = messages.map((m, i) => (m.images?.length && i !== lastImages ? { ...m, images: undefined } : m));

  // History is everything between the system prompt and the current request; drop it
  // oldest-first, a whole turn at a time, so history still starts with a user message.
  let request = opts.requestIndex ?? messages.map((m) => m.role).lastIndexOf('user');
  while (!fits() && request > 1) {
    do {
      messages.splice(1, 1);
      request--;
      droppedMessages++;
    } while (request > 1 && messages[1]?.role !== 'user');
  }

  // Then this task's own oldest steps: a step is an assistant message and what answers it.
  // The last two stay. The request gets a list of what the dropped ones did.
  const did: string[] = [];
  const ask = messages[request];
  while (ask && !fits()) {
    const starts = messages.flatMap((m, i) => (i > request && m.role === 'assistant' ? [i] : []));
    const next = starts[1];
    if (starts.length <= 2 || next === undefined) break;
    const gone = messages.splice(request + 1, next - request - 1);
    droppedMessages += gone.length;
    for (const m of gone) for (const c of m.toolCalls ?? []) did.push(`${c.name} ${JSON.stringify(c.arguments).slice(0, 80)}`);
    messages[request] = { ...ask, content: `${ask.content}\n\n[Earlier steps of this task, left out to save context. They were already done${did.length ? `: ${did.slice(-20).join('; ')}` : ''}]` };
  }

  for (let i = 0; i < 12 && !fits(); i++) {
    const longest = messages.reduce((best, m, j) => (m.role !== 'system' && m.content.length > (messages[best]?.content.length ?? 0) ? j : best), messages.findIndex((m) => m.role !== 'system'));
    const m = messages[longest];
    if (!m || m.content.length < 1500) break;
    const excess = (estimateTokens(messages) - limit) * CHARS_PER_TOKEN;
    messages[longest] = { ...m, content: cutMiddle(m.content, Math.max(1200, Math.min(m.content.length - 200, m.content.length - excess - 100))) };
  }
  return result();
}
