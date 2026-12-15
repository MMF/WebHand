import { useState } from 'react';
import { clearHistory, listConversations, toJson } from '../../shared/historyStore';
import { downloadText } from '../../ui/download';
import { dbClear } from '../../shared/db';

const btn = 'rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium dark:border-zinc-700';

/** Export and clear what LocalPilot stores (all of it is on this computer only). */
export function DataSection() {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <p className="text-zinc-500">Chats, recordings, shortcuts and schedules are stored only in this browser profile. Nothing is sent anywhere.</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn}
          onClick={() => void listConversations().then((cs) => downloadText(`localpilot-history-${new Date().toISOString().slice(0, 10)}.json`, toJson(cs), 'application/json'))}
        >
          Export chat history (JSON)
        </button>
        <button
          type="button"
          className={`${btn} text-red-600 dark:text-red-400`}
          onClick={() =>
            void clearHistory().then(() => {
              setNote('Chat history cleared.');
              void chrome.storage.session.remove('panel/conversation');
            })
          }
        >
          Clear chat history
        </button>
        <button type="button" className={`${btn} text-red-600 dark:text-red-400`} onClick={() => void dbClear('recordings').then(() => setNote('Recordings cleared.'))}>
          Clear recordings
        </button>
      </div>
      {note && <p className="text-xs text-emerald-700 dark:text-emerald-400">{note}</p>}
    </div>
  );
}
