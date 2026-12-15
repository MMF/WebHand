/**
 * Claude through the official Anthropic SDK (Messages API, streamed).
 *
 * Nothing about a model is hard-coded: context window, output cap, vision, thinking modes,
 * effort levels, structured outputs and refusal fallbacks all come from the Models API.
 */
import Anthropic from '@anthropic-ai/sdk';
import { WebHandError, type LPError } from '../shared/errors';
import type { ProviderConfig } from '../shared/settings';
import { THINK_LEVELS, type ThinkLevel, type ThinkValue } from './think';
import type { Capability, ChatChunk, ChatMessage, ChatRequest, ModelInfo, Provider, ToolCall } from './types';

type BetaModelInfo = Anthropic.Beta.Models.BetaModelInfo;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type MessageCreateParams = Anthropic.Beta.Messages.MessageCreateParamsStreaming;

/** Lets /v1/models report `allowed_fallback_models`, and requests use `fallbacks`. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
/** Lets requests set what happens when a replayed thinking block fails the history check. */
const BINDING_BETA = 'thinking-binding-controls-2026-08-01';
const MAX_OUTPUT = 64_000;

export class AnthropicProvider implements Provider {
  readonly config: ProviderConfig;
  private readonly client: Anthropic;
  private readonly infos = new Map<string, BetaModelInfo>();

  constructor(config: ProviderConfig) {
    this.config = config;
    this.client = new Anthropic({
      apiKey: config.apiKey || null,
      baseURL: config.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '') || undefined,
      // An extension's service worker counts as a browser. The key is the user's own, typed
      // into the settings page and stored only in this browser.
      dangerouslyAllowBrowser: true,
      maxRetries: 2,
    });
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    try {
      const out: ModelInfo[] = [];
      for await (const m of this.client.beta.models.list({ betas: [FALLBACK_BETA] }, { signal })) {
        this.infos.set(m.id, m);
        out.push(toModelInfo(m));
      }
      return out;
    } catch (err) {
      throw mapError(err, this.config);
    }
  }

  async describeModel(id: string, signal?: AbortSignal): Promise<ModelInfo> {
    return toModelInfo(await this.info(id, signal));
  }

  private async info(id: string, signal?: AbortSignal): Promise<BetaModelInfo> {
    const cached = this.infos.get(id);
    if (cached) return cached;
    try {
      const m = await this.client.beta.models.retrieve(id, { betas: [FALLBACK_BETA] }, { signal });
      this.infos.set(id, m);
      return m;
    } catch (err) {
      throw mapError(err, this.config);
    }
  }

  async *chat(req: ChatRequest): AsyncGenerator<ChatChunk, void, undefined> {
    const info = await this.info(req.model, req.signal);
    const caps = info.capabilities;
    const { system, messages } = toAnthropicMessages(req.messages);
    const betas: string[] = [];
    const params: MessageCreateParams = {
      model: req.model,
      max_tokens: Math.min(MAX_OUTPUT, info.max_tokens ?? MAX_OUTPUT),
      messages,
      stream: true,
      // Tools and the system prompt are the same every step: cache them.
      cache_control: { type: 'ephemeral' },
      ...(system ? { system } : {}),
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters as unknown as Anthropic.Beta.Messages.BetaTool.InputSchema,
              // Inputs stream as they are written; the agent loop validates every input
              // against its schema before running a tool.
              eager_input_streaming: true,
            })),
          }
        : {}),
    };

    // Thinking: adaptive where the model has it. WebHand trims old tool results to fit the
    // context, which edits history; "drop_block" degrades (drops stale thinking) instead of
    // failing the request.
    const adaptive = caps?.thinking.types.adaptive.supported === true;
    if (req.think === false && caps?.thinking.types.disabled.supported) {
      params.thinking = { type: 'disabled' };
    } else if (adaptive) {
      params.thinking = { type: 'adaptive', display: 'summarized', block_binding: { prefix_mismatch_behavior: 'drop_block' } };
      betas.push(BINDING_BETA);
    }
    const effort = effortFor(req.think, info);
    if (effort) params.output_config = { ...params.output_config, effort };
    if (req.format && caps?.structured_outputs.supported) {
      params.output_config = { ...params.output_config, format: { type: 'json_schema', schema: req.format } };
    }
    // If the model's safety classifiers decline, let the API re-run the request on the
    // fallback model Anthropic recommends for that kind of refusal.
    if (info.allowed_fallback_models?.length) {
      params.fallbacks = 'default';
      betas.push(FALLBACK_BETA);
    }
    if (betas.length) params.betas = betas;

    const started = Date.now();
    let message: Anthropic.Beta.Messages.BetaMessage | undefined;
    for (let attempt = 0; !message; attempt++) {
      try {
        const stream = this.client.beta.messages.stream(params, { signal: req.signal });
        for await (const event of stream) {
          if (event.type !== 'content_block_delta') continue;
          if (event.delta.type === 'text_delta') yield { type: 'content', text: event.delta.text };
          else if (event.delta.type === 'thinking_delta') yield { type: 'thinking', text: event.delta.thinking };
        }
        message = await stream.finalMessage();
      } catch (err) {
        if (req.signal.aborted) throw new WebHandError({ code: 'ABORTED', message: 'Stopped.' });
        // A structured-output schema the API won't take: run without it (the prompt has the schema).
        if (err instanceof Anthropic.BadRequestError && params.output_config?.format && attempt === 0) {
          params.output_config = { ...params.output_config, format: null };
          continue;
        }
        // With eager input streaming, a tool input that can't be parsed (or a dropped
        // connection) rejects without an API error: re-issue the turn, twice at most.
        if (!(err instanceof Anthropic.APIError) && attempt < 2) continue;
        throw mapError(err, this.config);
      }
    }

    if (message.stop_reason === 'refusal') {
      yield { type: 'content', text: '\n\n(Claude declined to continue this request.)' };
    } else {
      const calls = message.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === 'tool_use');
      // A tool input cut off at the output limit can still look valid: never run it.
      if (message.stop_reason === 'max_tokens' && calls.length) {
        throw new WebHandError({ code: 'HTTP_ERROR', message: 'Claude hit the output limit in the middle of a tool call. Try again, or ask for a smaller step.' });
      }
      for (const b of calls) {
        const call: ToolCall = { id: b.id, name: b.name, arguments: isObject(b.input) ? b.input : {} };
        yield { type: 'tool_call', call };
      }
    }
    yield { type: 'raw', raw: { provider: 'anthropic', content: message.content } };

    const u = message.usage;
    const totalMs = Date.now() - started;
    yield {
      type: 'done',
      stats: {
        promptTokens: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        completionTokens: u.output_tokens,
        totalMs,
        tokensPerSecond: u.output_tokens ? u.output_tokens / (totalMs / 1000) : undefined,
      },
    };
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** ModelInfo for the panel and the context budget, from the Models API. */
export function toModelInfo(m: BetaModelInfo): ModelInfo {
  const caps = m.capabilities;
  const capabilities: Capability[] = ['completion', 'tools'];
  if (caps?.image_input.supported) capabilities.push('vision');
  if (caps?.thinking.supported || caps?.effort.supported) capabilities.push('thinking');
  const levels = THINK_LEVELS.filter((l) => caps?.effort.supported && caps.effort[l]?.supported);
  const values: ThinkValue[] = [...(caps?.thinking.types.disabled.supported ? [false as const] : []), ...levels];
  return {
    id: m.id,
    family: m.display_name,
    capabilities,
    ...(m.max_input_tokens ? { contextLength: m.max_input_tokens } : {}),
    ...(values.length ? { thinking: { values } } : caps?.thinking.supported ? { thinking: { values: [false, true] } } : {}),
  };
}

/** The effort to send for the panel's thinking level, if the model takes that level. */
export function effortFor(think: ThinkValue | undefined, m: BetaModelInfo): ThinkLevel | undefined {
  const eff = m.capabilities?.effort;
  if (!eff?.supported || typeof think !== 'string') return undefined;
  return eff[think]?.supported ? think : undefined;
}

const mediaType = (b64: string): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' =>
  b64.startsWith('iVBOR') ? 'image/png' : b64.startsWith('UklGR') ? 'image/webp' : b64.startsWith('R0lGOD') ? 'image/gif' : 'image/jpeg';

const imageBlocks = (images: string[] | undefined): Anthropic.Beta.Messages.BetaImageBlockParam[] =>
  (images ?? []).map((data) => ({ type: 'image', source: { type: 'base64', media_type: mediaType(data), data } }));

/**
 * WebHand's history → Messages API. System messages become the system prompt; tool results
 * go into the next user turn (first, as the API requires); a result whose call was written
 * as text (no tool_use block to answer) is passed as plain text instead.
 */
export function toAnthropicMessages(input: ChatMessage[]): { system: string; messages: MessageParam[] } {
  const system: string[] = [];
  const out: MessageParam[] = [];
  let openCalls = new Set<string>();
  const push = (role: 'user' | 'assistant', blocks: ContentBlockParam[]) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last && last.role === role && Array.isArray(last.content)) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of input) {
    if (m.role === 'system') {
      system.push(m.content);
    } else if (m.role === 'assistant') {
      let blocks: ContentBlockParam[];
      if (m.raw?.provider === 'anthropic') {
        // Unchanged, thinking signatures included.
        blocks = m.raw.content as ContentBlockParam[];
      } else {
        blocks = [
          ...(m.content.trim() ? [{ type: 'text' as const, text: m.content }] : []),
          ...(m.toolCalls ?? []).map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.arguments })),
        ];
      }
      openCalls = new Set(blocks.flatMap((b) => (b.type === 'tool_use' ? [b.id] : [])));
      push('assistant', blocks.length ? blocks : [{ type: 'text', text: '(no reply)' }]);
    } else if (m.role === 'tool' && m.toolCallId && openCalls.has(m.toolCallId)) {
      const content = [...(m.content ? [{ type: 'text' as const, text: m.content }] : []), ...imageBlocks(m.images)];
      push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: content.length ? content : [{ type: 'text', text: '(empty)' }] }]);
    } else {
      const text = m.role === 'tool' ? `Result of ${m.toolName ?? 'the tool'}:\n${m.content}` : m.content;
      push('user', [...imageBlocks(m.images), ...(text.trim() ? [{ type: 'text' as const, text }] : [])]);
    }
  }
  if (out[0]?.role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '(Conversation start.)' }] });
  // Every tool_use needs a tool_result right after it. Results trimmed to fit the context
  // (or never run, after a Stop) are answered with a short placeholder.
  for (let i = 0; i < out.length; i++) {
    const m = out[i] as MessageParam;
    if (m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    const ids = m.content.flatMap((b) => (b.type === 'tool_use' ? [b.id] : []));
    if (!ids.length) continue;
    let next = out[i + 1];
    if (!next || next.role !== 'user' || !Array.isArray(next.content)) {
      next = { role: 'user', content: [] };
      out.splice(i + 1, 0, next);
    }
    const blocks = next.content as ContentBlockParam[];
    const answered = new Set(blocks.flatMap((b) => (b.type === 'tool_result' ? [b.tool_use_id] : [])));
    const missing = ids.filter((id) => !answered.has(id)).map((id): ContentBlockParam => ({ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: '(Result not available: removed to save space, or the step was not run.)' }] }));
    blocks.unshift(...missing);
  }
  return { system: system.join('\n\n'), messages: out };
}

/** SDK errors → the same actionable errors the other providers give. */
export function mapError(err: unknown, config: ProviderConfig): WebHandError {
  if (err instanceof WebHandError) return err;
  const e = (x: LPError) => new WebHandError(x);
  if (err instanceof Anthropic.APIUserAbortError) return e({ code: 'ABORTED', message: 'Stopped.' });
  if (err instanceof Anthropic.APIConnectionError) {
    return e({ code: 'PROVIDER_UNREACHABLE', message: `Can't reach the Anthropic API at ${config.baseUrl}. Check your internet connection.`, detail: err.message, help: 'provider' });
  }
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return e({ code: 'AUTH_FAILED', message: 'The Anthropic API rejected the API key. Check it in the settings page.', detail: err.message, help: 'provider' });
  }
  if (err instanceof Anthropic.NotFoundError) return e({ code: 'MODEL_NOT_FOUND', message: 'Model not found on the Anthropic API. Pick another model.', detail: err.message });
  if (err instanceof Anthropic.RateLimitError) return e({ code: 'HTTP_ERROR', message: 'The Anthropic API is rate-limiting requests (HTTP 429). Wait a moment and try again.', detail: err.message });
  if (err instanceof Anthropic.APIError) return e({ code: 'HTTP_ERROR', message: `The Anthropic API returned an error${err.status ? ` (HTTP ${err.status})` : ''}: ${err.message}`.slice(0, 400), detail: err.message });
  return e({ code: 'UNKNOWN', message: err instanceof Error ? err.message : String(err) });
}
