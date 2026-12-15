import { useState } from 'react';
import { clearHistory, listConversations, toJson } from '../../shared/historyStore';
import { downloadText } from '../../ui/download';
import { dbClear } from '../../shared/db';
import { btn } from '../ui';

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
        <button
          type="button"
          className={btn.danger}
          onClick={() =>
            void clearHistory().then(() => {
              setNote('Chat history cleared.');
              void chrome.storage.session.remove('panel/conversation');
            })
          }
        >
          Clear chat history
        </button>
        <button type="button" className={btn.danger} onClick={() => void dbClear('recordings').then(() => setNote('Recordings cleared.'))}>
          Clear recordings
        </button>
      </div>
      {note && <p className="text-xs text-emerald-700 dark:text-emerald-400">{note}</p>}
    </div>
  );
}
