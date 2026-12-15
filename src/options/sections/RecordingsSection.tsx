import { useEffect, useState } from 'react';
import { deleteRecording, listRecordings, stepsToText, type Recording } from '../../shared/recordings';
import { deleteShortcut, getShortcuts } from '../../shared/shortcuts';

/** Recorded workflows (IndexedDB): review steps and screenshots, delete. */
export function RecordingsSection() {
  const [list, setList] = useState<Recording[]>([]);
  const refresh = () => void listRecordings().then(setList);
  useEffect(refresh, []);
  if (!list.length) return <p className="text-zinc-500">No recordings yet. Press ⏺ in the side panel, do the task yourself, then stop and save it as a shortcut.</p>;
  return (
    <ul className="space-y-3" data-testid="recording-list">
      {list.map((r) => (
        <li key={r.id} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <details>
            <summary className="cursor-pointer">
              <span className="font-mono font-medium">/{r.name}</span> · {r.steps.length} steps · {new Date(r.createdAt).toLocaleString()}
            </summary>
            <ol className="mt-2 space-y-1.5">
              {stepsToText(r.steps)
                .split('\n')
                .map((line, i) => (
                  <li key={i} className="text-xs">
                    {line}
                  </li>
                ))}
            </ol>
            <div className="mt-2 flex flex-wrap gap-1">
              {r.steps.flatMap((s, i) => (s.thumb ? [<img key={i} src={s.thumb} alt={`Step ${i + 1}`} className="h-16 rounded border border-zinc-200 dark:border-zinc-700" />] : []))}
            </div>
          </details>
          <button
            type="button"
            className="mt-2 rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
            onClick={() =>
              void (async () => {
                await deleteRecording(r.id);
                for (const s of await getShortcuts()) if (s.recordingId === r.id) await deleteShortcut(s.id);
                refresh();
              })()
            }
          >
            Delete recording and its shortcut
          </button>
        </li>
      ))}
    </ul>
  );
}
