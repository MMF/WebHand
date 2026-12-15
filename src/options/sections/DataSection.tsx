import { useState } from 'react';
import { clearHistory, listConversations, toJson } from '../../shared/historyStore';
import { downloadText } from '../../ui/download';
import { dbClear } from '../../shared/db';
import { saveSchedules } from '../../shared/schedules';
import { saveShortcuts } from '../../shared/shortcuts';
import { btn } from '../ui';

const CLEAR: { what: string; run: () => Promise<unknown> }[] = [
  { what: 'chat history', run: () => clearHistory().then(() => chrome.storage.session.remove('panel/conversation')) },
  { what: 'recordings', run: () => dbClear('recordings') },
  { what: 'shortcuts', run: () => saveShortcuts([]) },
  { what: 'scheduled tasks', run: () => saveSchedules([]) },
];

/** Export and clear what WebHand stores (all of it is on this computer only). */
export function DataSection() {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn.secondary}
          onClick={() => void listConversations().then((cs) => downloadText(`webhand-history-${new Date().toISOString().slice(0, 10)}.json`, toJson(cs), 'application/json'))}
        >
          Export chat history (JSON)
        </button>
        {CLEAR.map(({ what, run }) => (
          <button key={what} type="button" className={btn.danger} onClick={() => confirm(`Delete all ${what}? This can't be undone.`) && void run().then(() => setNote(`All ${what} deleted.`))}>
            Clear {what}
          </button>
        ))}
      </div>
      {note && <p className="text-xs text-emerald-700 dark:text-emerald-400">{note}</p>}
    </div>
  );
}
