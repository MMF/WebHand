/** Errors that cross context boundaries (worker → panel) as plain, serializable data. */
export type LPErrorCode =
  | 'PROVIDER_UNREACHABLE' // nothing listening at the base URL
  | 'CORS_BLOCKED' // Ollama refused the chrome-extension:// origin (403)
  | 'AUTH_FAILED' // OpenAI-compatible server rejected the API key
  | 'MODEL_NOT_FOUND'
  | 'NO_MODEL_SELECTED'
  | 'NO_TOOL_SUPPORT' // model can't do native tool calling (phase 3 falls back to JSON)
  | 'DEBUGGER_REFUSED' // chrome.debugger couldn't attach (chrome:// pages, Web Store…)
  | 'PAGE_RESTRICTED' // Chrome doesn't let extensions read this page (chrome://, Web Store…)
  | 'NO_TAB'
  | 'STALE_REF' // element ref from an older snapshot / page
  | 'HTTP_ERROR'
  | 'BAD_TOOL_CALL' // the model's output was cut off or wasn't a valid tool call (the agent retries)
  | 'BAD_RESPONSE'
  | 'ABORTED'
  | 'UNKNOWN';

/** Section of the settings page that explains how to fix the error. */
export type HelpTopic = 'setup-cors' | 'setup-ollama' | 'provider' | 'models';

export interface LPError {
  code: LPErrorCode;
  message: string;
  detail?: string;
  help?: HelpTopic;
}

export class WebHandError extends Error {
  readonly code: LPErrorCode;
  readonly detail: string | undefined;
  readonly help: HelpTopic | undefined;

  constructor(e: LPError) {
    super(e.message);
    this.name = 'WebHandError';
    this.code = e.code;
    this.detail = e.detail;
    this.help = e.help;
  }

  toJSON(): LPError {
    return { code: this.code, message: this.message, detail: this.detail, help: this.help };
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof WebHandError && err.code === 'ABORTED')
  );
}

/** Normalize anything thrown into a serializable LPError. */
export function toLPError(err: unknown): LPError {
  if (err instanceof WebHandError) return err.toJSON();
  if (isAbortError(err)) return { code: 'ABORTED', message: 'Stopped.' };
  if (err instanceof Error) return { code: 'UNKNOWN', message: err.message };
  return { code: 'UNKNOWN', message: String(err) };
}
