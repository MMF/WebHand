import type { ProviderType } from '../shared/settings';

/** One entry in the settings page's provider list. */
export interface ProviderPreset {
  id: string;
  label: string;
  /** Wire protocol. */
  type: ProviderType;
  baseUrl: string;
  /** Runs on this machine (no page data leaves it). */
  local: boolean;
  /** Needs an API key. */
  needsKey: boolean;
  /** Where to create a key. */
  keyUrl?: string;
  hint?: string;
}

/**
 * Local servers first (the default is Ollama), then hosted APIs. Hosted ones that speak the
 * OpenAI chat-completions protocol share one client; Claude uses the official Anthropic SDK.
 */
export const PRESETS: readonly ProviderPreset[] = [
  { id: 'ollama', label: 'Ollama (local)', type: 'ollama', baseUrl: 'http://localhost:11434', local: true, needsKey: false },
  { id: 'lmstudio', label: 'LM Studio (local)', type: 'openai', baseUrl: 'http://localhost:1234/v1', local: true, needsKey: false },
  { id: 'llamacpp', label: 'llama.cpp server (local)', type: 'openai', baseUrl: 'http://localhost:8080/v1', local: true, needsKey: false, hint: 'Start it with --jinja for tool calling.' },
  { id: 'vllm', label: 'vLLM (local)', type: 'openai', baseUrl: 'http://localhost:8000/v1', local: true, needsKey: false },
  { id: 'anthropic', label: 'Claude (Anthropic API)', type: 'anthropic', baseUrl: 'https://api.anthropic.com', local: false, needsKey: true, keyUrl: 'https://platform.claude.com/settings/keys' },
  { id: 'openai', label: 'OpenAI API', type: 'openai', baseUrl: 'https://api.openai.com/v1', local: false, needsKey: true, keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'deepseek', label: 'DeepSeek API', type: 'openai', baseUrl: 'https://api.deepseek.com/v1', local: false, needsKey: true, keyUrl: 'https://platform.deepseek.com/api_keys' },
  { id: 'gemini', label: 'Google Gemini API', type: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', local: false, needsKey: true, keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'mistral', label: 'Mistral API', type: 'openai', baseUrl: 'https://api.mistral.ai/v1', local: false, needsKey: true, keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'groq', label: 'Groq API', type: 'openai', baseUrl: 'https://api.groq.com/openai/v1', local: false, needsKey: true, keyUrl: 'https://console.groq.com/keys' },
  { id: 'xai', label: 'xAI Grok API', type: 'openai', baseUrl: 'https://api.x.ai/v1', local: false, needsKey: true, keyUrl: 'https://console.x.ai' },
  { id: 'openrouter', label: 'OpenRouter', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', local: false, needsKey: true, keyUrl: 'https://openrouter.ai/keys' },
  { id: 'custom', label: 'Other OpenAI-compatible server', type: 'openai', baseUrl: 'http://localhost:1234/v1', local: false, needsKey: false, hint: 'Any server with /v1/chat/completions.' },
];

export const presetById = (id: string | undefined): ProviderPreset | undefined => PRESETS.find((p) => p.id === id);

/** The preset this config came from, or the closest match for configs saved before presets existed. */
export function presetFor(config: { type: ProviderType; baseUrl: string; preset?: string }): ProviderPreset {
  return (
    presetById(config.preset) ??
    PRESETS.find((p) => p.type === config.type && p.baseUrl === config.baseUrl) ??
    (config.type === 'ollama' ? (PRESETS[0] as ProviderPreset) : (presetById('custom') as ProviderPreset))
  );
}

/** Whether page content sent to this provider leaves the machine. */
export function isLocalUrl(baseUrl: string): boolean {
  try {
    const h = new URL(baseUrl).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.local') || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(h);
  } catch {
    return false;
  }
}
