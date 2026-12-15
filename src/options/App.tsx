import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LPError } from '../shared/errors';
import type { ModelInfo } from '../providers/types';
import { getSettings, normalizeBaseUrl, saveSettings, type Settings } from '../shared/settings';
import { GROUPS, PANES, paneFor } from './nav';
import { AgentSection } from './sections/AgentSection';
import { ModelSection } from './sections/ModelSection';
import { ProviderSection } from './sections/ProviderSection';
import { SetupHelp } from './sections/SetupHelp';
import { SitesSection } from './sections/SitesSection';
import { DataSection } from './sections/DataSection';
import { RecordingsSection } from './sections/RecordingsSection';
import { SchedulesSection } from './sections/SchedulesSection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { DeveloperSection } from './sections/DeveloperSection';
import { BRIDGE_STATUS_KEY } from '../shared/bridgeProtocol';
import { btn, Card } from './ui';

export function App() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [hash, setHash] = useState(location.hash.slice(1));
  const [justSaved, setJustSaved] = useState(false);
  const [bridgeStatus, setBridgeStatus] = useState<string | null>(null);
  useEffect(() => {
    const read = () => void chrome.storage.session.get(BRIDGE_STATUS_KEY).then((r) => setBridgeStatus((r[BRIDGE_STATUS_KEY] as string | undefined) ?? null));
    read();
    const on = (changes: Record<string, chrome.storage.StorageChange>, area: string) => area === 'session' && BRIDGE_STATUS_KEY in changes && read();
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, []);

  useEffect(() => {
    void getSettings().then((s) => {
      setSaved(s);
      setDraft(s);
    });
  }, []);

  // The menu and "How to fix this" links only change the #hash.
  useEffect(() => {
    const onHash = () => setHash(location.hash.slice(1));
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  const pane = paneFor(hash);
  const ready = draft !== null;
  const menu = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ready) return;
    document.title = `${pane.label} · WebHand settings`;
    // A link to a part of a pane (#setup-cors) scrolls to it; a pane starts at the top.
    const part = pane.id === hash ? null : document.getElementById(hash);
    if (part) part.scrollIntoView({ block: 'start' });
    else window.scrollTo(0, 0);
    // In a narrow window the menu is a scrolling row: keep the current item in view.
    const item = menu.current?.querySelector<HTMLElement>('[aria-current]');
    if (item && menu.current) menu.current.scrollLeft = item.offsetLeft - 16;
  }, [ready, pane, hash]);

  if (!draft || !saved) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const save = async () => {
    const next = await saveSettings({ ...draft, provider: { ...draft.provider, baseUrl: normalizeBaseUrl(draft.provider.baseUrl) } });
    setSaved(next);
    setDraft(next);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1500);
  };

  const change = (patch: Partial<Settings>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const content: Record<string, ReactNode> = {
    provider: (
      <Card>
        <ProviderSection
          provider={draft.provider}
          onChange={(provider) => change({ provider })}
          apiKeys={draft.apiKeys}
          onApiKeys={(apiKeys) => change({ apiKeys })}
          models={models}
          onModels={(list, final) => {
            setModels(list);
            if (!final) return;
            // No default yet, or it isn't on this server: prefer a model with tool support.
            setDraft((d) =>
              d && list.length && !list.some((m) => m.id === d.defaultModel)
                ? { ...d, defaultModel: (list.find((m) => m.capabilities?.includes('tools')) ?? list[0])?.id ?? '' }
                : d,
            );
          }}
          onHelp={(topic: NonNullable<LPError['help']>) => void (location.hash = topic)}
        />
      </Card>
    ),
    models: <ModelSection draft={draft} models={models} onChange={change} />,
    setup: (
      <Card>
        <SetupHelp highlight={hash} />
      </Card>
    ),
    agent: <AgentSection draft={draft} onChange={change} />,
    sites: (
      <Card>
        <SitesSection />
      </Card>
    ),
    developer: <DeveloperSection draft={draft} bridgeStatus={bridgeStatus} onChange={change} />,
    shortcuts: (
      <Card>
        <ShortcutsSection />
      </Card>
    ),
    recordings: (
      <Card>
        <RecordingsSection />
      </Card>
    ),
    schedules: (
      <Card>
        <SchedulesSection />
      </Card>
    ),
    data: (
      <Card>
        <DataSection />
      </Card>
    ),
  };

  return (
    <div className="min-h-full bg-zinc-50 text-sm md:flex dark:bg-zinc-950">
      <aside className="sticky top-0 z-10 border-b border-zinc-200 bg-white md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col md:border-r md:border-b-0 dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center gap-2.5 px-5 pt-4 pb-2 md:pt-6 md:pb-4">
          <img src="/icons/icon-48.png" alt="" className="h-8 w-8" />
          <div className="leading-tight">
            <div className="font-semibold">WebHand</div>
            <div className="text-xs text-zinc-500">Settings</div>
          </div>
        </div>
        <nav ref={menu} aria-label="Settings" className="relative flex gap-1 overflow-x-auto px-3 pb-2 md:block md:flex-1 md:space-y-5 md:overflow-y-auto md:pb-6">
          {GROUPS.map((g) => (
            <div key={g.label} role="group" aria-label={g.label} className="flex shrink-0 gap-1 md:block md:space-y-0.5">
              <div aria-hidden className="hidden px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase md:block">
                {g.label}
              </div>
              {g.panes.map((p) => {
                const on = p === pane;
                return (
                  <a
                    key={p.id}
                    href={`#${p.id}`}
                    aria-current={on ? 'page' : undefined}
                    className={`flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                      on
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    <svg aria-hidden viewBox="0 0 20 20" className="h-4.5 w-4.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d={p.icon} />
                    </svg>
                    {p.label}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      <main className="min-w-0 flex-1 px-5 pt-6 pb-28 md:px-10 md:pt-10">
        <div className="mx-auto max-w-3xl">
          {/* Every pane stays mounted: half-typed forms survive, and the model list loads wherever you land. */}
          {PANES.map((p) => (
            <div key={p.id} hidden={p !== pane} data-pane={p.id}>
              <header className="mb-6">
                <h1 className="text-xl font-semibold tracking-tight">{p.label}</h1>
                <p className="mt-1 text-zinc-500 dark:text-zinc-400">{p.intro}</p>
              </header>
              <div className="space-y-5">{content[p.id]}</div>
            </div>
          ))}
        </div>
      </main>

      {(dirty || justSaved) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex justify-center px-4 md:left-60">
          <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white py-2 pr-2 pl-4 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
            {dirty ? (
              <>
                <span className="mr-4 text-zinc-600 dark:text-zinc-300">Unsaved changes</span>
                <button type="button" onClick={() => setDraft(saved)} className={btn.ghost}>
                  Discard
                </button>
                <button type="button" onClick={() => void save()} className={btn.primary}>
                  Save
                </button>
              </>
            ) : (
              <span className="py-1.5 pr-2 font-medium text-emerald-700 dark:text-emerald-400">Saved</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
