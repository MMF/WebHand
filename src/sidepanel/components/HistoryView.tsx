import { useEffect, useState } from 'react';
import { deleteConversation, HISTORY_CHANGED, listConversations, toJson, toMarkdown, type Conversation } from '../../shared/historyStore';
import { downloadText, fileSlug } from '../../ui/download';

interface Props {
  currentId: string;
  onOpen: (c: Conversation) => void;
  onClose: () => void;
}

/** Searchable chat history (IndexedDB), with Markdown / JSON export. */
export function HistoryView({ currentId, onOpen, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Conversation[] | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    void listConversations(query).then((r) => live && setItems(r));
    return () => {
      live = false;
    };
  }, [query, tick]);
  useEffect(() => {
    const l = (msg: unknown) => {
      if ((msg as { type?: string } | null)?.type === HISTORY_CHANGED) setTick((t) => t + 1);
    };
    chrome.runtime.onMessage.addListener(l);
    return () => chrome.runtime.onMessage.removeListener(l);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="history">
      <div className="flex items-center gap-2 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <input
          autoFocus
          aria-label="Search history"
          placeholder="Search chats…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900"
        />
        <button type="button" className="text-xs text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => items && downloadText(`localpilot-history-${new Date().toISOString().slice(0, 10)}.json`, toJson(items), 'application/json')}>
          Export JSON
        </button>
        <button type="button" className="rounded-md px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800" onClick={onClose}>
          Close
        </button>
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
        {items?.length === 0 && <li className="p-4 text-center text-xs text-zinc-500">{query ? 'No chats match.' : 'No saved chats yet.'}</li>}
        {items?.map((c) => (
          <li key={c.id} className={`group px-3 py-2 ${c.id === currentId ? 'bg-indigo-50 dark:bg-indigo-950/30' : ''}`} data-testid="history-item">
            <button type="button" className="block w-full text-left" onClick={() => onOpen(c)}>
              <div className="truncate text-sm font-medium">
                {c.source === 'schedule' && <span title={`Scheduled: ${c.scheduleName ?? ''}`}>⏰ </span>}
                {c.title}
              </div>
              <div className="text-[11px] text-zinc-500">
                {new Date(c.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {Math.ceil(c.messages.length / 2)} turn{c.messages.length > 2 ? 's' : ''}
              </div>
            </button>
            <div className="mt-1 flex gap-3 text-[11px]">
              <button type="button" className="text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => downloadText(`${fileSlug(c.title)}.md`, toMarkdown(c), 'text/markdown')}>
                Markdown
              </button>
              <button type="button" className="text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => downloadText(`${fileSlug(c.title)}.json`, toJson([c]), 'application/json')}>
                JSON
              </button>
              <button
                type="button"
                className="text-red-600 hover:underline dark:text-red-400"
                onClick={() => void deleteConversation(c.id).then(() => setTick((t) => t + 1))}
                aria-label={`Delete ${c.title}`}
              >
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
