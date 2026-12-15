import { WebHandError } from '../shared/errors';
import { arr, isRecord, num, str } from '../shared/guards';
import { normalizeBaseUrl, type ProviderConfig } from '../shared/settings';
import { badResponse, badToolCall, isBadOutput, request } from './http';
import { readNdjson } from './streams';
import { parseThinking } from './think';
import type { Capability, ChatChunk, ChatMessage, ChatRequest, LoadedModel, ModelInfo, Provider, Runner, ToolCall } from './types';

const KNOWN_CAPS: readonly Capability[] = ['completion', 'tools', 'vision', 'thinking', 'embedding'];

/** Runner per "<base URL> <model>", from whichever endpoint reported it last. For error details. */
const runners = new Map<string, Runner>();

/** "mlx", "llamacpp", "ggml"… → one of two names. GGUF files always run on llama.cpp. */
export function parseRunner(runner: unknown, format?: unknown): Runner | undefined {
  const r = typeof runner === 'string' ? runner : '';
  if (/mlx/i.test(r)) return 'mlx';
  if (/llama|ggml|gguf/i.test(r) || format === 'gguf') return 'llama';
  return undefined;
}

/**
 * Bytes of attention cache per token of context (16-bit keys and values). Hybrid models
 * keep it only in their full-attention layers.
 */
export function kvBytesPerToken(info: Record<string, unknown>): number | undefined {
  const get = (suffix: string) => Object.entries(info).find(([k]) => k.endsWith(suffix) && !k.startsWith('general.'))?.[1];
  const blocks = num(get('.block_count'));
  const heads = num(get('.attention.head_count'));
  const rawKv = get('.attention.head_count_kv');
  const width = num(get('.embedding_length'));
  const key = num(get('.attention.key_length')) ?? (width && heads ? width / heads : undefined);
  const value = num(get('.attention.value_length')) ?? key;
  if (!blocks || !key || !value) return undefined;
  // Some models list the cached heads per layer.
  const total = Array.isArray(rawKv) ? rawKv.reduce((n: number, h) => n + (num(h) ?? 0), 0) : (num(rawKv) ?? 0) * Math.ceil(blocks / (num(get('.full_attention_interval')) || 1));
  return total ? total * (key + value) * 2 : undefined;
}

const sameModel = (a: string, b: string) => a.replace(/:latest$/, '') === b.replace(/:latest$/, '');

export class OllamaProvider implements Provider {
  readonly config: ProviderConfig;
  private readonly base: string;

  constructor(config: ProviderConfig) {
    this.config = config;
    this.base = normalizeBaseUrl(config.baseUrl);
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const [res] = await Promise.all([
      request(this.config, `${this.base}/api/tags`, { signal }),
      this.probeOrigin(signal),
    ]);
    const json: unknown = await res.json();
    if (!isRecord(json)) throw badResponse('/api/tags is not an object');
    return arr(json.models)
      .filter(isRecord)
      .map((m): ModelInfo => {
        const details = isRecord(m.details) ? m.details : {};
        return {
          id: str(m.model) ?? str(m.name) ?? '',
          sizeBytes: num(m.size),
          parameterSize: str(details.parameter_size),
          quantization: str(details.quantization_level),
          family: str(details.family) || undefined,
          runner: parseRunner(details.runner, details.format),
          capabilities: Array.isArray(m.capabilities) ? parseCaps(m.capabilities) : undefined,
        };
      })
      .filter((m) => m.id && !/embed/i.test(m.id) && !m.capabilities?.includes('embedding'))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Chrome omits the Origin header on the extension's GET requests but sends it on POSTs,
   * so without OLLAMA_ORIGINS, /api/tags succeeds while every chat fails with 403.
   * A POST to /api/show for a model that doesn't exist answers 404 when the origin is
   * allowed and 403 when it isn't, which surfaces the CORS problem up front.
   */
  private async probeOrigin(signal?: AbortSignal): Promise<void> {
    try {
      await request(this.config, `${this.base}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'webhand-origin-probe' }),
        signal,
      });
    } catch (err) {
      if (err instanceof WebHandError && err.code === 'CORS_BLOCKED') throw err;
      // 404 (expected) or anything else: the origin is accepted.
    }
  }

  runnerOf(id: string): Runner | undefined {
    return runners.get(`${this.base} ${id}`);
  }

  private noteRunner(id: string, runner: Runner | undefined): Runner | undefined {
    if (runner) runners.set(`${this.base} ${id}`, runner);
    return runner;
  }

  async loaded(id: string, signal?: AbortSignal): Promise<LoadedModel | undefined> {
    try {
      const res = await request(this.config, `${this.base}/api/ps`, { signal });
      const json: unknown = await res.json();
      if (!isRecord(json)) return undefined;
      const hit = arr(json.models)
        .filter(isRecord)
        .find((m) => sameModel(str(m.model) ?? str(m.name) ?? '', id));
      if (!hit) return undefined;
      const details = isRecord(hit.details) ? hit.details : {};
      return { contextLength: num(hit.context_length), runner: this.noteRunner(id, parseRunner(hit.runner, details.format)) };
    } catch {
      return undefined; // older Ollama, or not loaded yet: unknown, not an error
    }
  }

  /** Size on disk, which /api/show doesn't report. */
  private async sizeOf(id: string, signal?: AbortSignal): Promise<number | undefined> {
    try {
      const json: unknown = await (await request(this.config, `${this.base}/api/tags`, { signal })).json();
      return isRecord(json) ? num(arr(json.models).filter(isRecord).find((m) => sameModel(str(m.model) ?? str(m.name) ?? '', id))?.size) : undefined;
    } catch {
      return undefined;
    }
  }

  async describeModel(id: string, signal?: AbortSignal): Promise<ModelInfo> {
    const res = await request(this.config, `${this.base}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: id }),
      signal,
    });
    const json: unknown = await res.json();
    if (!isRecord(json)) throw badResponse('/api/show is not an object');
    const details = isRecord(json.details) ? json.details : {};
    let contextLength: number | undefined;
    if (isRecord(json.model_info)) {
      for (const [k, v] of Object.entries(json.model_info)) {
        if (k.endsWith('.context_length')) contextLength = num(v);
      }
    }
    return {
      id,
      sizeBytes: await this.sizeOf(id, signal),
      runner: this.noteRunner(id, parseRunner(details.runner, details.format)),
      kvBytesPerToken: isRecord(json.model_info) ? kvBytesPerToken(json.model_info) : undefined,
      parameterSize: str(details.parameter_size) || undefined,
      quantization: str(details.quantization_level) || undefined,
      family: str(details.family) || undefined,
      // Older Ollama versions don't report capabilities: leave undefined = unknown.
      capabilities: Array.isArray(json.capabilities) ? parseCaps(json.capabilities) : undefined,
      contextLength,
      thinking: parseThinking(json.thinking),
    };
  }

  async *chat(req: ChatRequest): AsyncGenerator<ChatChunk, void, undefined> {
    const res = await request(this.config, `${this.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: req.model,
        messages: req.messages.map(toOllamaMessage),
        stream: true,
        ...(req.tools?.length
          ? { tools: req.tools.map((t) => ({ type: 'function', function: t })) }
          : {}),
        ...(req.think !== undefined ? { think: req.think } : {}),
        ...(req.format ? { format: req.format } : {}),
        options: { temperature: req.temperature, num_ctx: req.numCtx, ...(req.numPredict ? { num_predict: req.numPredict } : {}) },
      }),
      signal: req.signal,
    });
    if (!res.body) throw badResponse('empty body');

    let callSeq = 0;
    for await (const line of readNdjson(res.body, req.signal)) {
      if (!isRecord(line)) continue;
      const error = str(line.error);
      if (error) {
        throw new WebHandError({ code: isBadOutput(error) ? 'BAD_TOOL_CALL' : 'HTTP_ERROR', message: `Ollama: ${error}` });
      }
      const msg = isRecord(line.message) ? line.message : {};
      const thinking = str(msg.thinking);
      if (thinking) yield { type: 'thinking', text: thinking };
      const content = str(msg.content);
      if (content) yield { type: 'content', text: content };
      for (const call of arr(msg.tool_calls)) {
        const parsed = parseToolCall(call, ++callSeq);
        if (parsed) yield { type: 'tool_call', call: parsed };
      }

      if (line.done === true) {
        const evalCount = num(line.eval_count);
        const evalNs = num(line.eval_duration);
        const totalNs = num(line.total_duration);
        yield {
          type: 'done',
          ...(line.done_reason === 'length' ? { cut: true } : {}),
          stats: {
            promptTokens: num(line.prompt_eval_count),
            completionTokens: evalCount,
            tokensPerSecond: evalCount && evalNs ? evalCount / (evalNs / 1e9) : undefined,
            totalMs: totalNs ? totalNs / 1e6 : undefined,
          },
        };
        return;
      }
    }
    yield { type: 'done', stats: {} };
  }
}

function parseCaps(raw: unknown[]): Capability[] {
  return raw.filter((c): c is Capability => KNOWN_CAPS.includes(c as Capability));
}

function toOllamaMessage(m: ChatMessage): Record<string, unknown> {
  const out: Record<string, unknown> = { role: m.role, content: m.content };
  if (m.images?.length) out.images = m.images;
  if (m.toolCalls?.length) {
    out.tool_calls = m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } }));
  }
  if (m.toolName) out.tool_name = m.toolName;
  return out;
}

/** Ollama gives arguments as an object; some templates leak a JSON string instead. */
export function parseToolCall(raw: unknown, seq: number): ToolCall | null {
  if (!isRecord(raw) || !isRecord(raw.function)) return null;
  const name = str(raw.function.name);
  if (!name) return null;
  let args: unknown = raw.function.arguments;
  if (typeof args === 'string') {
    try {
      args = args.trim() ? JSON.parse(args) : {};
    } catch {
      throw badToolCall(name, String(args));
    }
  }
  return { id: str(raw.id) ?? `call_${seq}`, name, arguments: isRecord(args) ? args : {} };
}
