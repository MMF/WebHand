import type { ChatMessage } from '../providers/types';

/**
 * Context limits come only from the server, never from model names, so new models work
 * unchanged. The effective window is the smallest known of:
 *  - the user's num_ctx setting,
 *  - the model's maximum (/api/show model_info.<arch>.context_length),
 *  - what Ollama actually loaded (/api/ps context_length). Runners may ignore num_ctx
 *    (e.g. MLX loading 65536 while we asked for 16384), or load less to fit memory.
 */
export interface ContextLimits {
  setting: number;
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

/** Room left for the reply (and thinking) when fitting the prompt. */
export const replyReserve = (budget: number): number => Math.max(1024, Math.floor(budget * 0.2));

/** Character cap for the auto page outline: at most ~35% of the window. */
export function pageCharsFor(budget: number, setting: number): number {
  return Math.max(1000, Math.min(setting, Math.floor(budget * 0.35 * CHARS_PER_TOKEN)));
}

export interface FitResult {
  messages: ChatMessage[];
  compactedToolResults: number;
  droppedMessages: number;
}

/**
 * Make the conversation fit `budget - reserve` tokens:
 *  1. replace older tool results with their one-line summaries (newest stays full),
 *  2. drop older images (newest message with images keeps them),
 *  3. drop the oldest history turns, keeping the system prompt and the current request.
 * `summaries` maps tool-call ids to short summaries.
 */
export function fitToBudget(input: ChatMessage[], budget: number, summaries: Map<string, string> = new Map()): FitResult {
  const limit = budget - replyReserve(budget);
  let messages = [...input];
  let compactedToolResults = 0;
  let droppedMessages = 0;
  if (estimateTokens(messages) <= limit) return { messages, compactedToolResults, droppedMessages };

  const lastTool = messages.map((m) => m.role).lastIndexOf('tool');
  messages = messages.map((m, i) => {
    if (m.role !== 'tool' || i === lastTool) return m;
    compactedToolResults++;
    const summary = (m.toolCallId && summaries.get(m.toolCallId)) || `${m.toolName ?? 'tool'} result omitted to save context.`;
    return { ...m, content: `[Earlier result, compacted] ${summary}`, images: undefined };
  });
  if (estimateTokens(messages) <= limit) return { messages, compactedToolResults, droppedMessages };

  const lastImages = messages.map((m) => Boolean(m.images?.length)).lastIndexOf(true);
  messages = messages.map((m, i) => (m.images?.length && i !== lastImages ? { ...m, images: undefined } : m));

  // History is everything between the system prompt and the current request (the last
  // user message); drop it oldest-first, a whole turn at a time, so history still starts
  // with a user message.
  const current = () => messages.map((m) => m.role).lastIndexOf('user');
  while (estimateTokens(messages) > limit && current() > 1) {
    do {
      messages.splice(1, 1);
      droppedMessages++;
    } while (current() > 1 && messages[1]?.role !== 'user');
  }
  return { messages, compactedToolResults, droppedMessages };
}
