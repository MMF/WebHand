import type { LPError } from '../shared/errors';
import { openOptions } from '../shared/messages';

const TITLES: Partial<Record<LPError['code'], string>> = {
  PROVIDER_UNREACHABLE: 'Model server not reachable',
  CORS_BLOCKED: 'Ollama blocked the extension (CORS)',
  AUTH_FAILED: 'Authentication failed',
  MODEL_NOT_FOUND: 'Model not found',
  NO_MODEL_SELECTED: 'No model selected',
  NO_TOOL_SUPPORT: 'Model lacks tool support',
  DEBUGGER_REFUSED: 'Debugger could not attach',
  PAGE_RESTRICTED: 'Page not accessible',
};

export function ErrorCallout({
  error,
  inOptions = false,
  onHelp,
}: {
  error: LPError;
  /** On the settings page, jump to the section instead of opening a new tab. */
  inOptions?: boolean;
  onHelp?: (topic: NonNullable<LPError['help']>) => void;
}) {
  if (error.code === 'ABORTED') {
    return <div className="text-xs text-zinc-500 italic">Stopped.</div>;
  }
  const help = error.help;
  return (
    <div
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 p-2.5 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
    >
      <div className="font-medium">{TITLES[error.code] ?? 'Error'}</div>
      <div className="mt-0.5">{error.message}</div>
      {error.detail && (
        <div className="mt-1 font-mono text-[11px] break-words opacity-70">{error.detail}</div>
      )}
      {help && (
        <button
          type="button"
          className="mt-1.5 text-xs font-medium underline"
          onClick={() => (inOptions && onHelp ? onHelp(help) : openOptions(help))}
        >
          How to fix this →
        </button>
      )}
    </div>
  );
}
