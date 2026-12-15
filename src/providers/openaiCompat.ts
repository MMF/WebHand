import { LocalPilotError } from '../shared/errors';
import { arr, isRecord, num, str } from '../shared/guards';
import { normalizeBaseUrl, type ProviderConfig } from '../shared/settings';
import { badResponse, request } from './http';
import { readSse } from './streams';
import type { ChatChunk, ChatMessage, ChatRequest, ModelInfo, Provider, ToolCall } from './types';

/** LM Studio, llama.cpp server, vLLM, and anything else that speaks /v1/chat/completions. */
export class OpenAICompatProvider implements Provider {
  readonly config: ProviderConfig;
  private readonly base: string;

  constructor(config: ProviderConfig) {
    this.config = config;
    // Accept both "http://host:1234" and "http://host:1234/v1".
    const b = normalizeBaseUrl(config.baseUrl);
    this.base = /\/v\d+$/.test(b) ? b : `${b}/v1`;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.config.apiKey) h.Authorization = `Bearer ${this.config.apiKey}`;
    return h;
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await request(this.config, `${this.base}/models`, { headers: this.headers(), signal });
    const json: unknown = await res.json();
    if (!isRecord(json)) throw badResponse('/models is not an object');
    return arr(json.data)
      .filter(isRecord)
      .map((m): ModelInfo => ({ id: str(m.id) ?? '' }))
      .filter((m) => m.id && !/embed/i.test(m.id))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async describeModel(id: string): Promise<ModelInfo> {
    // The OpenAI API has no capability endpoint; capabilities stay unknown.
    return { id };
  }

  async *chat(req: ChatRequest): AsyncGenerator<ChatChunk, void, undefined> {
    const res = await request(this.config, `${this.base}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        model: req.model,
        stream: true,
        stream_options: { include_usage: true },
        temperature: req.temperature,
        messages: toOpenAIMessages(req.messages),
        // `think` isn't sent: OpenAI-compatible servers have no common equivalent.
        ...(req.format ? { response_format: { type: 'json_schema', json_schema: { name: 'data', schema: req.format } } } : {}),
        ...(req.tools?.length
          ? { tools: req.tools.map((t) => ({ type: 'function', function: t })) }
          : {}),
      }),
      signal: req.signal,
    });
    if (!res.body) throw badResponse('empty body');

    const started = Date.now();
    // Tool calls stream as fragments keyed by index; arguments arrive as partial JSON text.
    const pending = new Map<number, { id: string; name: string; args: string }>();
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    for await (const payload of readSse(res.body, req.signal)) {
      let json: unknown;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }
      if (!isRecord(json)) continue;
      if (isRecord(json.error)) {
        throw new LocalPilotError({
          code: 'HTTP_ERROR',
          message: `Model server: ${str(json.error.message) ?? 'unknown error'}`,
        });
      }
      if (isRecord(json.usage)) {
        promptTokens = num(json.usage.prompt_tokens);
        completionTokens = num(json.usage.completion_tokens);
      }
      const choice = arr(json.choices).find(isRecord);
      const delta = choice && isRecord(choice.delta) ? choice.delta : undefined;
      if (!delta) continue;
      // llama.cpp / vLLM / LM Studio expose reasoning under one of these names.
      const thinking = str(delta.reasoning_content) ?? str(delta.reasoning);
      if (thinking) yield { type: 'thinking', text: thinking };
      const content = str(delta.content);
      if (content) yield { type: 'content', text: content };
      for (const tc of arr(delta.tool_calls).filter(isRecord)) {
        const index = num(tc.index) ?? 0;
        const fn = isRecord(tc.function) ? tc.function : {};
        const cur = pending.get(index) ?? { id: '', name: '', args: '' };
        cur.id ||= str(tc.id) ?? '';
        cur.name += str(fn.name) ?? '';
        cur.args += str(fn.arguments) ?? '';
        pending.set(index, cur);
      }
    }
    for (const [index, c] of [...pending].sort((a, b) => a[0] - b[0])) {
      yield { type: 'tool_call', call: finishCall(c, index) };
    }
    const totalMs = Date.now() - started;
    yield {
      type: 'done',
      stats: {
        promptTokens,
        completionTokens,
        totalMs,
        tokensPerSecond: completionTokens ? completionTokens / (totalMs / 1000) : undefined,
      },
    };
  }
}

function finishCall(c: { id: string; name: string; args: string }, index: number): ToolCall {
  let parsed: unknown = {};
  try {
    parsed = c.args ? JSON.parse(c.args) : {};
  } catch {
    /* malformed: the loop reports missing args back to the model */
  }
  return { id: c.id || `call_${index + 1}`, name: c.name, arguments: isRecord(parsed) ? parsed : {} };
}

/**
 * OpenAI-style APIs take images only in user messages: a tool result's image (screenshot,
 * zoom) follows it as a user message. All tool results of one step must stay together, so
 * the images go after the last of them.
 */
export function toOpenAIMessages(messages: ChatMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let pending: ChatMessage[] = [];
  const flush = () => {
    for (const t of pending) {
      out.push(toOpenAIMessage({ role: 'user', content: `Image from the ${t.toolName ?? 'tool'} result above.`, images: t.images }));
    }
    pending = [];
  };
  for (const m of messages) {
    if (m.role !== 'tool') flush();
    out.push(toOpenAIMessage(m));
    if (m.role === 'tool' && m.images?.length) pending.push(m);
  }
  flush();
  return out;
}

function toOpenAIMessage(m: ChatMessage): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId ?? '', content: m.content };
  const content = m.images?.length
    ? [
        { type: 'text', text: m.content },
        ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${img}` } })),
      ]
    : m.content;
  const out: Record<string, unknown> = { role: m.role, content };
  if (m.toolCalls?.length) {
    out.tool_calls = m.toolCalls.map((c) => ({
      id: c.id,
      type: 'function',
      function: { name: c.name, arguments: JSON.stringify(c.arguments) },
    }));
  }
  return out;
}
