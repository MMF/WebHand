import { useState, type ReactNode } from 'react';
import { clearHistory, listConversations, toJson } from '../../shared/historyStore';
import { downloadText } from '../../ui/download';
import { dbClear } from '../../shared/db';
import { saveSchedules } from '../../shared/schedules';
import { saveShortcuts } from '../../shared/shortcuts';
import { btn, Rows } from '../ui';

const CLEAR: { what: string; hint: string; run: () => Promise<unknown> }[] = [
  { what: 'chat history', hint: 'Every chat and every scheduled run in History.', run: () => clearHistory().then(() => chrome.storage.session.remove('panel/conversation')) },
  { what: 'recordings', hint: 'Workflows you recorded. Shortcuts made from them lose their steps.', run: () => dbClear('recordings') },
  { what: 'shortcuts', hint: 'All / shortcuts, with their start pages.', run: () => saveShortcuts([]) },
  { what: 'scheduled tasks', hint: 'Stops them too. Their past runs stay in History.', run: () => saveSchedules([]) },
];

/** Not a <label>: a click on the text must not press a delete button. */
function Item({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="min-w-0 flex-1 basis-52">
        <div className="font-medium">{title}</div>
        <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{hint}</div>
      </div>
      {children}
    </div>
  );
}

/** Export and clear what WebHand stores (all of it is on this computer only). */
export function DataSection() {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Rows>
        <Item title="Export chat history" hint="All chats and scheduled runs, as one JSON file.">
          <button
            type="button"
            className={`${btn.secondary} w-48`}
            onClick={() => void listConversations().then((cs) => downloadText(`webhand-history-${new Date().toISOString().slice(0, 10)}.json`, toJson(cs), 'application/json'))}
          >
            Export as JSON
          </button>
        </Item>
        {CLEAR.map(({ what, hint, run }) => (
          <Item key={what} title={what[0]?.toUpperCase() + what.slice(1)} hint={hint}>
            <button type="button" className={`${btn.dangerSolid} w-48`} onClick={() => confirm(`Delete all ${what}? This can't be undone.`) && void run().then(() => setNote(`All ${what} deleted.`))}>
              Clear {what}
            </button>
          </Item>
        ))}
      </Rows>
      {note && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          {note}
        </p>
      )}
    </div>
  );
}
