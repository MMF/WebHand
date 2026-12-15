import type { ThinkValue } from '../providers/think';

export type ProviderType = 'ollama' | 'openai' | 'anthropic';

export interface ProviderConfig {
  type: ProviderType;
  /** e.g. http://localhost:11434 (Ollama) or http://localhost:1234/v1 (LM Studio). */
  baseUrl: string;
  /** For hosted APIs and servers that require one. Stored only in this browser. */
  apiKey: string;
  /** Which entry of the provider list (src/providers/presets.ts) this is. */
  preset?: string;
}

export interface Settings {
  provider: ProviderConfig;
  /** Model that drives chat and (from phase 3) the agent loop. */
  defaultModel: string;
  /**
   * Dual-model mode: when the chat model can't see images, screenshots are described by this
   * model and the text goes to the chat model. Empty = off.
   */
  visionModel: string;
  /** Per-model "accepts images" override (OpenAI-compatible servers don't report it). */
  visionOverrides: Record<string, 'auto' | 'yes' | 'no'>;
  temperature: number;
  /** Choose the context window from the model and this computer's memory (see agent/autoContext). */
  numCtxAuto: boolean;
  /** The context window when numCtxAuto is off. Read it through resolveContext, not directly. */
  numCtx: number;
  /** Run the model test when the default model changes (models on this computer only). */
  autoModelTest: boolean;
  /** Agent loop step limit (phase 3). */
  maxSteps: number;
  /** Tabs the agent may have open at once; going over it asks the user. */
  maxAgentTabs: number;
  /** Screenshots are downscaled to this width before being sent to the model. */
  screenshotMaxWidth: number;
  /** Preferred `think` level for new chats; resolved against each model's supported values. */
  thinkLevel: ThinkValue;
  /** Attach the active tab's URL, title and snapshot to every message. */
  autoPageContext: boolean;
  /** Character cap for the auto-attached snapshot. */
  pageContextChars: number;
  /** Show the agent's animated cursor on the page. */
  showCursor: boolean;
  cursorSpeed: CursorSpeed;
  /** run_js: off by default; when on, it asks on "Ask before acting" sites only. */
  allowRunJs: boolean;
  /** Let MCP clients (Claude Code…) drive the browser through the native-messaging bridge. */
  mcpBridge: boolean;
  /** API keys per provider preset, so switching providers keeps each key. Stored locally only. */
  apiKeys: Record<string, string>;
}

export type CursorSpeed = 'slow' | 'normal' | 'fast';
/** Glide time before each click/hover/drag. */
export const CURSOR_MS: Record<CursorSpeed, number> = { slow: 600, normal: 300, fast: 120 };

export const DEFAULT_BASE_URLS: Record<ProviderType, string> = {
  ollama: 'http://localhost:11434',
  openai: 'http://localhost:1234/v1',
  anthropic: 'https://api.anthropic.com',
};

/** The fixed default before Auto existed. Saved settings hold it even if the user never chose it. */
const OLD_NUM_CTX = 16384;

export const DEFAULT_SETTINGS: Settings = {
  provider: { type: 'ollama', baseUrl: DEFAULT_BASE_URLS.ollama, apiKey: '', preset: 'ollama' },
  defaultModel: '',
  visionModel: '',
  visionOverrides: {},
  temperature: 0.2,
  numCtxAuto: true,
  numCtx: OLD_NUM_CTX,
  autoModelTest: true,
  maxSteps: 500,
  maxAgentTabs: 6,
  screenshotMaxWidth: 1280,
  thinkLevel: 'low',
  autoPageContext: true,
  pageContextChars: 8000,
  showCursor: true,
  cursorSpeed: 'normal',
  allowRunJs: false,
  mcpBridge: false,
  apiKeys: {},
};

const KEY = 'settings';

/** Merge stored values over defaults, so new settings added later get sane values. */
export function withDefaults(stored: Partial<Settings> | undefined): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    // Saved before Auto existed: a context size the user picked stays; the old default becomes Auto.
    numCtxAuto: stored?.numCtxAuto ?? (stored?.numCtx === undefined || stored.numCtx === OLD_NUM_CTX),
    provider: { ...DEFAULT_SETTINGS.provider, ...stored?.provider },
  };
}

export async function getSettings(): Promise<Settings> {
  const res = await chrome.storage.local.get(KEY);
  return withDefaults(res[KEY] as Partial<Settings> | undefined);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = withDefaults({ ...(await getSettings()), ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

/** Subscribe to settings changes from any context. Returns an unsubscribe function. */
export function onSettingsChanged(cb: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[KEY]) {
      cb(withDefaults(changes[KEY].newValue as Partial<Settings> | undefined));
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}
