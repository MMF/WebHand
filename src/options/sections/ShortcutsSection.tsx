import { useEffect, useState } from 'react';
import { deleteShortcut, getShortcuts, normalizeName, onShortcutsChanged, upsertShortcut, type Shortcut } from '../../shared/shortcuts';
import { newId } from '../../ui/format';
import { input } from '../ui';

const btn = 'rounded-md px-2.5 py-1 text-xs font-medium';

function Editor({ initial, onDone }: { initial: Shortcut | null; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [startUrl, setStartUrl] = useState(initial?.startUrl ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      if (!prompt.trim()) throw new Error('Write the prompt.');
      await upsertShortcut({
        ...(initial ?? { id: newId(), createdAt: Date.now() }),
        name: normalizeName(name),
        prompt: prompt.trim(),
        ...(startUrl.trim() ? { startUrl: startUrl.trim() } : { startUrl: undefined }),
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800" data-testid="shortcut-editor">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs text-zinc-500">Name (type /name in the panel)</span>
          <input aria-label="Shortcut name" className={input} value={name} placeholder="weekly-report" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-zinc-500">Start page (optional)</span>
          <input aria-label="Start page" className={input} value={startUrl} placeholder="https://…" onChange={(e) => setStartUrl(e.target.value)} />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs text-zinc-500">Prompt</span>
        <textarea aria-label="Shortcut prompt" className={`${input} min-h-20`} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      {initial?.recordingId && <p className="text-xs text-zinc-500">⏺ Includes a recorded workflow (see Recordings) as a guide.</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className={`${btn} bg-indigo-600 text-white`} onClick={() => void save()}>
          Save shortcut
        </button>
        <button type="button" className={`${btn} text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800`} onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** "/" shortcuts: saved prompts (saved immediately). */
export function ShortcutsSection() {
  const [list, setList] = useState<Shortcut[]>([]);
  const [editing, setEditing] = useState<Shortcut | 'new' | null>(null);
  useEffect(() => {
    void getShortcuts().then(setList);
    return onShortcutsChanged(setList);
  }, []);
  return (
    <div className="space-y-3">
      <p className="text-zinc-500">Type <code>/</code> in the panel to pick one. Text after the name is added to the prompt, e.g. <code>/summarize in French</code>.</p>
      {list.length > 0 && (
        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800" data-testid="shortcut-list">
          {list.map((s) => (
            <li key={s.id} className="flex items-start gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-mono font-medium">
                  /{s.name} {s.recordingId && <span title="Recorded workflow">⏺</span>}
                </div>
                <div className="truncate text-xs text-zinc-500">{s.prompt}</div>
              </div>
              <button type="button" className={`${btn} text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950`} onClick={() => setEditing(s)}>
                Edit
              </button>
              <button type="button" aria-label={`Delete /${s.name}`} className={`${btn} text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950`} onClick={() => void deleteShortcut(s.id)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <Editor key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
      ) : (
        <button type="button" className={`${btn} border border-zinc-300 dark:border-zinc-700`} onClick={() => setEditing('new')}>
          New shortcut
        </button>
      )}
    </div>
  );
}
