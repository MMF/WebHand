import type { ModelInfo } from '../../providers/types';
import { openOptions } from '../../shared/messages';
import { SITE_MODE_LABELS, type SiteMode } from '../../shared/permissions';
import { modelLabel } from '../../ui/format';

interface Props {
  models: ModelInfo[];
  model: string;
  loading: boolean;
  /** Runner and loaded context, shown on hover. */
  modelTitle: string;
  onModelHover: () => void;
  onModel: (id: string) => void;
  onRefresh: () => void;
  onNewChat: () => void;
  onHistory: () => void;
  /** Permission mode of the target tab's site (null on non-web pages). */
  site: { host: string; mode: SiteMode } | null;
  onSiteMode: (m: SiteMode) => void;
}

const MODE_STYLE: Record<SiteMode, string> = {
  ask: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  auto: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  blocked: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
};
const MODE_SHORT: Record<SiteMode, string> = { ask: 'Ask first', auto: 'Auto', blocked: 'Blocked' };

/** One-click site permission: a native select styled as a chip. */
function SiteChip({ site, onSiteMode }: { site: { host: string; mode: SiteMode }; onSiteMode: (m: SiteMode) => void }) {
  return (
    <label className={`relative flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${MODE_STYLE[site.mode]}`} title={`${site.host}: ${SITE_MODE_LABELS[site.mode]}. Delete, share, move, send, buy and download always ask. A change here lasts until Chrome closes; add the site in settings to keep it.`}>
      {MODE_SHORT[site.mode]} ▾
      <select
        aria-label={`Site permission for ${site.host}`}
        data-testid="site-mode"
        className="absolute inset-0 cursor-pointer opacity-0"
        value={site.mode}
        onChange={(e) => onSiteMode(e.target.value as SiteMode)}
      >
        {(Object.keys(SITE_MODE_LABELS) as SiteMode[]).map((m) => (
          <option key={m} value={m}>
            {SITE_MODE_LABELS[m]} on {site.host}
          </option>
        ))}
      </select>
    </label>
  );
}

const iconBtn =
  'rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100';

export function Header({ models, model, loading, modelTitle, onModelHover, onModel, onRefresh, onNewChat, onHistory, site, onSiteMode }: Props) {
  const known = models.some((m) => m.id === model);
  return (
    <header className="flex items-center gap-1 border-b border-zinc-200 px-2 py-1.5 dark:border-zinc-800">
      <img src="/icons/icon-32.png" alt="" className="h-5 w-5" />
      <select
        aria-label="Model"
        title={modelTitle}
        onMouseEnter={onModelHover}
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
      {site && <SiteChip site={site} onSiteMode={onSiteMode} />}
      <button type="button" className={iconBtn} title="Refresh models" onClick={onRefresh}>
        <svg viewBox="0 0 20 20" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M16 10a6 6 0 1 1-1.8-4.3M16 3.5v3.2h-3.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button type="button" className={iconBtn} title="History" aria-label="History" onClick={onHistory}>
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M3.5 10a6.5 6.5 0 1 0 2-4.7M3.5 3.5v3h3" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M10 6.5V10l2.5 1.5" strokeLinecap="round" />
        </svg>
      </button>
      <button type="button" className={iconBtn} title="New chat" onClick={onNewChat}>
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M10 4v12M4 10h12" strokeLinecap="round" />
        </svg>
      </button>
      <button type="button" className={iconBtn} title="Settings" aria-label="Settings" onClick={() => openOptions()}>
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="10" cy="10" r="2.5" />
          <path d="M8.5 4.3L8.7 2.1L11.3 2.1L11.5 4.3L13.0 4.9L14.7 3.5L16.5 5.3L15.1 7.0L15.7 8.5L17.9 8.7L17.9 11.3L15.7 11.5L15.1 13.0L16.5 14.7L14.7 16.5L13.0 15.1L11.5 15.7L11.3 17.9L8.7 17.9L8.5 15.7L7.0 15.1L5.3 16.5L3.5 14.7L4.9 13.0L4.3 11.5L2.1 11.3L2.1 8.7L4.3 8.5L4.9 7.0L3.5 5.3L5.3 3.5L7.0 4.9Z" strokeLinejoin="round" />
        </svg>
      </button>
    </header>
  );
}
