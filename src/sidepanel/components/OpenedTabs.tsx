import type { UIMessage } from '../../shared/chat';

const count = (n: number) => `${n} tab${n === 1 ? '' : 's'}`;

/** "WebHand opened N tabs. [Close them] [Keep]" at the end of a task. */
export function OpenedTabs({ tabs, busy, onClose, onKeep }: { tabs: NonNullable<UIMessage['openedTabs']>; busy: boolean; onClose: () => void; onKeep: () => void }) {
  const { open, closed, kept } = tabs;
  // After a click, the text reports what the worker confirmed, not what was asked.
  const text = kept
    ? `Kept ${count(open.length)} open.`
    : closed === undefined
      ? `WebHand opened ${count(open.length)}.`
      : open.length
        ? `Closed ${count(closed)}. ${count(open.length)} could not be closed: the page may be asking you to confirm.`
        : closed
          ? `Closed ${count(closed)}.`
          : 'Those tabs were already closed.';
  const button = 'rounded-md border border-zinc-300 px-2.5 py-1 font-medium disabled:opacity-40 dark:border-zinc-700';
  return (
    <div data-testid="opened-tabs" className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-zinc-200 pt-2 text-xs dark:border-zinc-800">
      <span className="mr-1" title={open.map((t) => t.title || t.url).join('\n')}>
        {text}
      </span>
      {!kept && open.length > 0 && (
        <>
          <button type="button" className={button} disabled={busy} onClick={onClose}>
            Close them
          </button>
          <button type="button" className={button} onClick={onKeep}>
            Keep
          </button>
        </>
      )}
    </div>
  );
}
