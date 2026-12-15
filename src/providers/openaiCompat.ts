import { WebHandError } from '../shared/errors';
import { arr, isRecord, num, str } from '../shared/guards';
import { normalizeBaseUrl, type ProviderConfig } from '../shared/settings';
import { badResponse, badToolCall, isBadOutput, request } from './http';
import { readSse } from './streams';
import type { Capability, ChatChunk, ChatMessage, ChatRequest, ModelInfo, Provider, ToolCall } from './types';

/** Request fields a server refused, per base URL, so later turns don't send them. */
const refused = new Map<string, Set<string>>();

/**
 * Anything that speaks /v1/chat/completions: LM Studio, llama.cpp server, vLLM, and the
 * OpenAI, DeepSeek, Gemini, Mistral, Groq, xAI and OpenRouter APIs.
 */
export class OpenAICompatProvider implements Provider {
  readonly config: ProviderConfig;
  private readonly base: string;
  private models: ModelInfo[] | undefined;

  constructor(config: ProviderConfig) {
    this.config = config;
    this.base = apiBase(config.baseUrl);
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
    this.models = arr(json.data)
      .filter(isRecord)
      .map(parseModel)
      .filter((m) => m.id && !NOT_CHAT.test(m.id))
      .sort((a, b) => a.id.localeCompare(b.id));
    return this.models;
  }

  async describeModel(id: string, signal?: AbortSignal): Promise<ModelInfo> {
    // Whatever /models reported (context length and capabilities on some servers).
    try {
      const list = this.models ?? (await this.listModels(signal));
      return list.find((m) => m.id === id) ?? { id };
    } catch {
      return { id };
    }
  }

  async *chat(req: ChatRequest): AsyncGenerator<ChatChunk, void, undefined> {
    const skip = refused.get(`${this.base} ${req.model}`) ?? new Set<string>();
    refused.set(`${this.base} ${req.model}`, skip);
    let res: Response | undefined;
    for (let attempt = 0; !res; attempt++) {
      const body: Record<string, unknown> = {
        model: req.model,
        stream: true,
        messages: toOpenAIMessages(req.messages),
        // `think` isn't sent: OpenAI-compatible servers have no common equivalent.
        ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: t })) } : {}),
      };
      if (!skip.has('stream_options')) body.stream_options = { include_usage: true };
      if (!skip.has('temperature')) body.temperature = req.temperature;
      if (req.format && !skip.has('response_format')) {
        body.response_format = skip.has('json_schema') ? { type: 'json_object' } : { type: 'json_schema', json_schema: { name: 'data', schema: req.format } };
      }
      try {
        res = await request(this.config, `${this.base}/chat/completions`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: req.signal });
      } catch (err) {
        // Hosted APIs differ: some reasoning models refuse `temperature`, some servers only
        // take json_object, some don't know stream_options. Drop what was refused and retry.
        const field = attempt < 4 && err instanceof WebHandError && err.code === 'HTTP_ERROR' ? refusedField(err.detail ?? '', body) : undefined;
        if (!field) throw err;
        skip.add(field);
      }
    }
    if (!res.body) throw badResponse('empty body');

    const started = Date.now();
    // Tool calls stream as fragments keyed by index; arguments arrive as partial JSON text.
    const pending = new Map<number, { id: string; name: string; args: string }>();
    let promptTokens: number | undefined;
    let completionTokens: number | undefined;
    let cut = false;
    for await (const payload of readSse(res.body, req.signal)) {
      let json: unknown;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }
      if (!isRecord(json)) continue;
      if (isRecord(json.error)) {
        throw new WebHandError({
          code: isBadOutput(str(json.error.message) ?? '') ? 'BAD_TOOL_CALL' : 'HTTP_ERROR',
          message: `Model server: ${str(json.error.message) ?? 'unknown error'}`,
        });
      }
      if (isRecord(json.usage)) {
        promptTokens = num(json.usage.prompt_tokens);
        completionTokens = num(json.usage.completion_tokens);
      }
      const choice = arr(json.choices).find(isRecord);
      if (choice?.finish_reason === 'length') cut = true;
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
      ...(cut ? { cut } : {}),
      stats: {
        promptTokens,
        completionTokens,
        totalMs,
        tokensPerSecond: completionTokens ? completionTokens / (totalMs / 1000) : undefined,
      },
    };
  }
}

/** Model ids that aren't chat models (OpenAI lists images, audio and embeddings too). */
const NOT_CHAT = /embed|whisper|tts|dall-e|moderation|transcribe|realtime|audio|image|search-preview|davinci|babbage|imagen|veo|aqa/i;

/** "http://host:1234" → "http://host:1234/v1"; a URL that already has a path is kept. */
export function apiBase(baseUrl: string): string {
  const b = normalizeBaseUrl(baseUrl);
  try {
    return new URL(b).pathname.replace(/\/+$/, '') ? b : `${b}/v1`;
  } catch {
    return /\/v\d+$/.test(b) ? b : `${b}/v1`;
  }
}

/** /models entry → ModelInfo, keeping whatever the server reports about context and features. */
export function parseModel(m: Record<string, unknown>): ModelInfo {
  const id = (str(m.id) ?? '').replace(/^models\//, '');
  const ctx = num(m.context_length) ?? num(m.context_window) ?? num(m.max_context_length) ?? (isRecord(m.top_provider) ? num(m.top_provider.context_length) : undefined);
  const caps = new Set<Capability>();
  // OpenRouter
  const arch = isRecord(m.architecture) ? m.architecture : undefined;
  if (arch && arr(arch.input_modalities).includes('image')) caps.add('vision');
  const params = arr(m.supported_parameters);
  if (params.includes('tools')) caps.add('tools');
  if (params.includes('reasoning')) caps.add('thinking');
  // Mistral
  const mc = isRecord(m.capabilities) ? m.capabilities : undefined;
  if (mc?.vision === true) caps.add('vision');
  if (mc?.function_calling === true) caps.add('tools');
  return {
    id,
    ...(ctx ? { contextLength: ctx } : {}),
    ...(caps.size ? { capabilities: ['completion', ...caps] } : {}),
  };
}

/** Which optional field an HTTP 400 complains about, if it's one we can leave out. */
export function refusedField(detail: string, body: Record<string, unknown>): string | undefined {
  if (!/HTTP 4(00|22)/.test(detail)) return undefined;
  if ('temperature' in body && /temperature/i.test(detail)) return 'temperature';
  if ('stream_options' in body && /stream_options/i.test(detail)) return 'stream_options';
  if ('response_format' in body && /response_format|json_schema|json schema/i.test(detail)) {
    return isRecord(body.response_format) && body.response_format.type === 'json_schema' ? 'json_schema' : 'response_format';
  }
  return undefined;
}

function finishCall(c: { id: string; name: string; args: string }, index: number): ToolCall {
  let parsed: unknown = {};
  try {
    parsed = c.args ? JSON.parse(c.args) : {};
  } catch {
    throw badToolCall(c.name, c.args);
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
