import type { PageContextView } from '../../shared/chat';

/** Shows what page context went with a user message; expands to the exact outline sent. */
export function ContextChip({ context }: { context: PageContextView }) {
  let host = context.url;
  try {
    host = new URL(context.url).host || context.url;
  } catch {
    /* keep raw */
  }
  const label = context.error && !context.snapshot ? `Page not readable: ${context.error.message}` : `${context.title || host}`;
  return (
    <details className="mt-1 max-w-[85%] min-w-0 self-end text-[11px] text-zinc-500 open:w-full open:max-w-full" data-testid="context-chip">
      <summary className="flex min-w-0 cursor-pointer items-center justify-end gap-1.5 select-none">
        {context.screenshot && <img src={context.screenshot} alt="Screenshot sent" className="h-5 rounded border border-zinc-200 dark:border-zinc-700" />}
        <span className="truncate">
          {context.snapshot !== undefined ? '📄 ' : ''}
          {label}
          {context.snapshot !== undefined && ` · ${context.elements} elements${context.truncated ? ' (truncated)' : ''}`}
          {context.described && ` · 👁 ${context.described.model}`}
        </span>
      </summary>
      {context.screenshot && <img src={context.screenshot} alt="" className="mt-1 w-full rounded border border-zinc-200 dark:border-zinc-700" />}
      {context.described && (
        <div data-testid="context-described" className="mt-1 rounded bg-sky-50 p-2 text-left whitespace-pre-wrap [overflow-wrap:anywhere] text-zinc-700 dark:bg-sky-950/40 dark:text-zinc-300">
          <div className="mb-1 font-medium">Described by {context.described.model} (the chat model can't see images):</div>
          {context.described.text}
        </div>
      )}
      {context.snapshot && (
        <pre data-testid="context-outline" className="mt-1 max-h-64 overflow-x-hidden overflow-y-auto rounded bg-zinc-50 p-2 text-left font-mono whitespace-pre-wrap [overflow-wrap:anywhere] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          {context.snapshot}
        </pre>
      )}
    </details>
  );
}
