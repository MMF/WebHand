import type { ProviderConfig } from '../shared/settings';
import { AnthropicProvider } from './anthropic';
import { OllamaProvider } from './ollama';
import { OpenAICompatProvider } from './openaiCompat';
import type { Provider } from './types';

export function createProvider(config: ProviderConfig): Provider {
  if (config.type === 'ollama') return new OllamaProvider(config);
  if (config.type === 'anthropic') return new AnthropicProvider(config);
  return new OpenAICompatProvider(config);
}

export type * from './types';
