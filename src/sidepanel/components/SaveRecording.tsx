import { useState } from 'react';
import type { ActiveRecording } from '../../background/recorder';
import { saveRecording, stepsToText } from '../../shared/recordings';
import { normalizeName, upsertShortcut } from '../../shared/shortcuts';
import { newId } from '../../ui/format';

/** After recording: review the steps and save them as a "/" shortcut. */
export function SaveRecording({ recording, onDone }: { recording: ActiveRecording; onDone: (saved: string | null) => void }) {
  let host = '';
  try {
    host = new URL(recording.startUrl).host;
  } catch {
    /* ignore */
  }
  const [name, setName] = useState(normalizeName(`${host.split('.')[0] ?? 'my'}-workflow`));
  const [prompt, setPrompt] = useState('Repeat the workflow I recorded.');
  const [error, setError] = useState<string | null>(null);
  const steps = stepsToText(recording.steps);

  const save = async () => {
    const n = normalizeName(name);
    try {
      const recId = newId();
      await upsertShortcut({ id: newId(), name: n, prompt, recordingId: recId, startUrl: recording.startUrl, createdAt: Date.now() });
      await saveRecording({ id: recId, name: n, startUrl: recording.startUrl, createdAt: Date.now(), steps: recording.steps });
      onDone(n);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-2 border-b border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900" data-testid="save-recording">
      <div className="font-medium">Recorded {recording.steps.length} steps. Save as a shortcut?</div>
      <ol className="max-h-40 list-decimal space-y-0.5 overflow-y-auto pl-5 text-zinc-700 dark:text-zinc-300" data-testid="recorded-steps">
        {steps.split('\n').map((l, i) => (
          <li key={i} className="[overflow-wrap:anywhere]">
            {l.replace(/^\d+\.\s*/, '')}
          </li>
        ))}
      </ol>
      <label className="block">
        <span className="text-zinc-500">Name</span>
        <div className="flex items-center gap-1">
          <span>/</span>
          <input aria-label="Shortcut name" value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 rounded border border-zinc-300 bg-white px-1.5 py-0.5 dark:border-zinc-700 dark:bg-zinc-950" />
        </div>
      </label>
      <label className="block">
        <span className="text-zinc-500">What it does (sent to the agent with the steps)</span>
        <textarea aria-label="Shortcut prompt" value={prompt} rows={2} onChange={(e) => setPrompt(e.target.value)} className="w-full rounded border border-zinc-300 bg-white px-1.5 py-0.5 dark:border-zinc-700 dark:bg-zinc-950" />
      </label>
      {error && <div className="text-red-600">{error}</div>}
      <div className="flex gap-2">
        <button type="button" className="rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white" onClick={() => void save()}>
          Save shortcut
        </button>
        <button type="button" className="rounded-md px-2.5 py-1 text-zinc-600 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:bg-zinc-800" onClick={() => onDone(null)}>
          Discard
        </button>
      </div>
    </div>
  );
}
