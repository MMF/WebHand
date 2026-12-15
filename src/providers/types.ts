import type { ObjectSchema } from '../shared/schema';
import type { ProviderConfig } from '../shared/settings';
import type { ThinkValue } from './think';

export type Capability = 'completion' | 'tools' | 'vision' | 'thinking' | 'embedding';

export interface ModelThinking {
  /** Accepted `think` values, from /api/show `thinking.values` (e.g. [false, "low", …, "max"]). */
  values: ThinkValue[];
  default?: ThinkValue;
}

export interface ModelInfo {
  id: string;
  sizeBytes?: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  /** Known only for Ollama. Undefined = unknown, not "none". */
  capabilities?: Capability[];
  contextLength?: number;
  thinking?: ModelThinking;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: ObjectSchema;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Base64 JPEG/PNG (no data: prefix) for vision models. */
  images?: string[];
  /** assistant: the tool calls it made. */
  toolCalls?: ToolCall[];
  /** tool: which tool / call this result answers. */
  toolName?: string;
  toolCallId?: string;
  /**
   * assistant: the provider's own copy of this turn (e.g. Claude's content blocks with
   * thinking signatures), sent back unchanged by the same provider. Others ignore it.
   */
  raw?: ProviderRaw;
}

export interface ProviderRaw {
  provider: 'anthropic';
  content: unknown[];
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  numCtx: number;
  signal: AbortSignal;
  tools?: ToolSpec[];
  /** Omitted = let the server decide. Validate with resolveThink() first. */
  think?: ThinkValue;
  /** Structured output: the reply must be JSON matching this schema. */
  format?: Record<string, unknown>;
}

export interface ChatStats {
  promptTokens?: number;
  completionTokens?: number;
  tokensPerSecond?: number;
  totalMs?: number;
  /** Effective context window used for this turn, and how it was derived. */
  contextWindow?: number;
  contextNote?: string;
}

export type ChatChunk =
  | { type: 'content'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  /** The provider's own copy of the assistant turn, to keep in the history. */
  | { type: 'raw'; raw: ProviderRaw }
  | { type: 'done'; stats: ChatStats };

export interface Provider {
  readonly config: ProviderConfig;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  describeModel(id: string, signal?: AbortSignal): Promise<ModelInfo>;
  /** Context the server actually loaded the model with (Ollama /api/ps), if loaded. */
  loadedContext?(id: string, signal?: AbortSignal): Promise<number | undefined>;
  chat(req: ChatRequest): AsyncGenerator<ChatChunk, void, undefined>;
}
