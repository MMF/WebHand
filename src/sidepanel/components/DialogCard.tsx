import { useEffect, useRef, useState } from 'react';
import type { OpenDialog } from '../hooks/useOpenDialogs';

const KIND: Record<OpenDialog['type'], string> = { alert: 'a message', confirm: 'a question', prompt: 'a question', beforeunload: '“Leave this page?”' };

function host(url: string): string {
  try {
    return new URL(url).hostname || 'The page';
  } catch {
    return 'The page';
  }
}

/** A page's alert, confirm or prompt: the page is frozen until somebody answers it, here or there. */
export function DialogCard({ dialog: d, onAnswer }: { dialog: OpenDialog; onAnswer: (accept: boolean, text?: string) => void }) {
  const [text, setText] = useState(d.defaultPrompt ?? '');
  const [sent, setSent] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: newer Chrome returns a promise here, which React would call as a cleanup.
    void box.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const answer = (accept: boolean) => {
    setSent(true);
    onAnswer(accept, accept && d.type === 'prompt' ? text : undefined);
  };
  const secondary = 'rounded-md border border-zinc-300 px-2.5 py-1 disabled:opacity-40 dark:border-zinc-700';
  return (
    <div ref={box} role="alertdialog" aria-label="Dialog on the page" data-testid="page-dialog" className="my-1.5 rounded-lg border border-sky-300 bg-sky-50 p-2.5 text-xs dark:border-sky-900 dark:bg-sky-950/40">
      <div className="font-semibold">
        {host(d.url)} shows {KIND[d.type]} <span className="font-normal text-zinc-500">({d.type})</span>
      </div>
      {d.message && (
        <div className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]" dir="auto">
          {d.message}
        </div>
      )}
      {d.userOnly ? (
        <div className="mt-1.5 text-zinc-600 dark:text-zinc-400">Chrome accepts no answer from WebHand for this one. Answer it on the page.</div>
      ) : (
        <form
          className="mt-2 flex flex-wrap gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            answer(true);
          }}
        >
          {d.type === 'prompt' && (
            <input aria-label="Answer to the page" dir="auto" className="w-full rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900" value={text} onChange={(e) => setText(e.target.value)} />
          )}
          <button type="submit" disabled={sent} className="rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white disabled:opacity-40">
            Accept
          </button>
          {d.type !== 'alert' && (
            <button type="button" disabled={sent} className={secondary} onClick={() => answer(false)}>
              Dismiss
            </button>
          )}
        </form>
      )}
    </div>
  );
}
