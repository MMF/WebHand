import { estimateRequest } from '../agent/contextBudget';
import { WebHandError } from '../shared/errors';
import type { ProviderConfig } from '../shared/settings';
import { AnthropicProvider } from './anthropic';
import { providerName } from './http';
import { OllamaProvider } from './ollama';
import { OpenAICompatProvider } from './openaiCompat';
import type { ChatRequest, Provider } from './types';

function build(config: ProviderConfig): Provider {
  if (config.type === 'ollama') return new OllamaProvider(config);
  if (config.type === 'anthropic') return new AnthropicProvider(config);
  return new OpenAICompatProvider(config);
}

const n = (x: number) => x.toLocaleString('en-US');

/** What was asked of which model: the facts needed to make sense of a model error. */
export function requestFacts(provider: Provider, req: ChatRequest): string {
  return [
    `prompt ~${n(estimateRequest(req.messages, req.tools))} tokens (estimate)`,
    ...(req.numPredict ? [`reply up to ${n(req.numPredict)}`] : []),
    `num_ctx ${n(req.numCtx)}`,
    `model ${req.model}`,
    `runner ${provider.config.type === 'ollama' ? (provider.runnerOf?.(req.model) ?? 'unknown') : providerName(provider.config)}`,
  ].join(' · ');
}

/** Every failed model request says how big it was and what it ran on. */
export function createProvider(config: ProviderConfig): Provider {
  const provider = build(config);
  const chat = provider.chat.bind(provider);
  provider.chat = async function* (req) {
    try {
      yield* chat(req);
    } catch (err) {
      if (req.signal.aborted || !(err instanceof WebHandError) || err.code === 'ABORTED') throw err;
      const { code, message, detail, help } = err.toJSON();
      throw new WebHandError({ code, message, detail: [detail, requestFacts(provider, req)].filter(Boolean).join('\n'), ...(help ? { help } : {}) });
    }
  };
  return provider;
}

export type * from './types';
