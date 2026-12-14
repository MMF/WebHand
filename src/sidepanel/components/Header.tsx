import type { ModelInfo } from '../../providers/types';
import { openOptions } from '../../shared/messages';
import { modelLabel } from '../../ui/format';

interface Props {
  models: ModelInfo[];
  model: string;
  loading: boolean;
  onModel: (id: string) => void;
  onRefresh: () => void;
  onNewChat: () => void;
}

const iconBtn =
  'rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100';

export function Header({ models, model, loading, onModel, onRefresh, onNewChat }: Props) {
  const known = models.some((m) => m.id === model);
  return (
    <header className="flex items-center gap-1 border-b border-zinc-200 px-2 py-1.5 dark:border-zinc-800">
      <img src="/icons/icon-32.png" alt="" className="h-5 w-5" />
      <select
        aria-label="Model"
        className="min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-1 font-medium hover:bg-zinc-100 focus:outline-none dark:hover:bg-zinc-800"
        value={model}
        onChange={(e) => onModel(e.target.value)}
        disabled={loading && !models.length}
      >
        {!known && <option value={model}>{model || (loading ? 'Loading models…' : 'No model')}</option>}
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {modelLabel(m)}
          </option>
        ))}
      </select>
      <button type="button" className={iconBtn} title="Refresh models" onClick={onRefresh}>
        <svg viewBox="0 0 20 20" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M16 10a6 6 0 1 1-1.8-4.3M16 3.5v3.2h-3.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button type="button" className={iconBtn} title="New chat" onClick={onNewChat}>
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M10 4v12M4 10h12" strokeLinecap="round" />
        </svg>
      </button>
      <button type="button" className={iconBtn} title="Options" onClick={() => openOptions()}>
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="10" cy="10" r="2.5" />
          <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" strokeLinecap="round" />
        </svg>
      </button>
    </header>
  );
}
