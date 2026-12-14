import { LocalPilotError } from '../shared/errors';
import { arr, isRecord, num, str } from '../shared/guards';
import { normalizeBaseUrl, type ProviderConfig } from '../shared/settings';
import { badResponse, request } from './http';
import { readNdjson } from './streams';
import type { Capability, ChatChunk, ChatRequest, ModelInfo, Provider } from './types';

const KNOWN_CAPS: readonly Capability[] = ['completion', 'tools', 'vision', 'thinking', 'embedding'];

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
          family: str(details.family),
        };
      })
      .filter((m) => m.id && !/embed/i.test(m.id))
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
        body: JSON.stringify({ model: 'localpilot-origin-probe' }),
        signal,
      });
    } catch (err) {
      if (err instanceof LocalPilotError && err.code === 'CORS_BLOCKED') throw err;
      // 404 (expected) or anything else: the origin is accepted.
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
    const caps = arr(json.capabilities).filter((c): c is Capability =>
      KNOWN_CAPS.includes(c as Capability),
    );
    let contextLength: number | undefined;
    if (isRecord(json.model_info)) {
      for (const [k, v] of Object.entries(json.model_info)) {
        if (k.endsWith('.context_length')) contextLength = num(v);
      }
    }
    return {
      id,
      parameterSize: str(details.parameter_size),
      quantization: str(details.quantization_level),
      family: str(details.family),
      // Older Ollama versions don't report capabilities: leave undefined = unknown.
      capabilities: Array.isArray(json.capabilities) ? caps : undefined,
      contextLength,
    };
  }

  async *chat(req: ChatRequest): AsyncGenerator<ChatChunk, void, undefined> {
    const res = await request(this.config, `${this.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: req.model,
        messages: req.messages.map((m) => ({
          role: m.role,
          content: m.content,
          ...(m.images?.length ? { images: m.images } : {}),
        })),
        stream: true,
        options: { temperature: req.temperature, num_ctx: req.numCtx },
      }),
      signal: req.signal,
    });
    if (!res.body) throw badResponse('empty body');

    for await (const line of readNdjson(res.body, req.signal)) {
      if (!isRecord(line)) continue;
      const error = str(line.error);
      if (error) {
        throw new LocalPilotError({ code: 'HTTP_ERROR', message: `Ollama: ${error}` });
      }
      const msg = isRecord(line.message) ? line.message : {};
      const thinking = str(msg.thinking);
      if (thinking) yield { type: 'thinking', text: thinking };
      const content = str(msg.content);
      if (content) yield { type: 'content', text: content };

      if (line.done === true) {
        const evalCount = num(line.eval_count);
        const evalNs = num(line.eval_duration);
        const totalNs = num(line.total_duration);
        yield {
          type: 'done',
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
