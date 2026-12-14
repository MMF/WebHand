import type { ProviderConfig } from '../shared/settings';
import { OllamaProvider } from './ollama';
import { OpenAICompatProvider } from './openaiCompat';
import type { Provider } from './types';

export function createProvider(config: ProviderConfig): Provider {
  return config.type === 'ollama' ? new OllamaProvider(config) : new OpenAICompatProvider(config);
}

export type * from './types';
