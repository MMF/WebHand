import type { ProviderConfig } from '../shared/settings';

export type Capability = 'completion' | 'tools' | 'vision' | 'thinking' | 'embedding';

export interface ModelInfo {
  id: string;
  sizeBytes?: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  /** Known only for Ollama (via /api/show). Undefined = unknown, not "none". */
  capabilities?: Capability[];
  contextLength?: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Base64 images (no data: prefix) for vision models. */
  images?: string[];
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  numCtx: number;
  signal: AbortSignal;
}

export interface ChatStats {
  promptTokens?: number;
  completionTokens?: number;
  /** Generation speed, when the server reports it. */
  tokensPerSecond?: number;
  totalMs?: number;
}

export type ChatChunk =
  | { type: 'content'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'done'; stats: ChatStats };

export interface Provider {
  readonly config: ProviderConfig;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  /** Fill in capabilities / context length for one model, where the server exposes them. */
  describeModel(id: string, signal?: AbortSignal): Promise<ModelInfo>;
  chat(req: ChatRequest): AsyncGenerator<ChatChunk, void, undefined>;
}
