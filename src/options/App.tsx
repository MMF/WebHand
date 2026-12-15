import { useCallback, useEffect, useState } from 'react';
import type { LPError } from '../shared/errors';
import type { ModelInfo } from '../providers/types';
import { getSettings, normalizeBaseUrl, saveSettings, type Settings } from '../shared/settings';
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
import { Card } from './ui';

export function App() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [highlight, setHighlight] = useState(location.hash.slice(1));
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

  const jump = useCallback((id: string) => {
    setHighlight(id);
    history.replaceState(null, '', `#${id}`);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const ready = draft !== null;
  // Deep links from the side panel (#setup-cors etc.).
  useEffect(() => {
    if (draft && highlight) setTimeout(() => document.getElementById(highlight)?.scrollIntoView({ block: 'start' }), 50);
    const onHash = () => jump(location.hash.slice(1));
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, [ready, jump]); // eslint-disable-line react-hooks/exhaustive-deps -- run once when loaded

  if (!draft || !saved) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const save = async () => {
    const next = await saveSettings({ ...draft, provider: { ...draft.provider, baseUrl: normalizeBaseUrl(draft.provider.baseUrl) } });
    setSaved(next);
    setDraft(next);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1500);
  };

  return (
    <div className="mx-auto max-w-3xl px-6 pt-8 pb-28">
      <header className="mb-6 flex items-center gap-3">
        <img src="/icons/icon-48.png" alt="" className="h-9 w-9" />
        <div>
          <h1 className="text-lg font-semibold">WebHand</h1>
          <p className="text-zinc-500">Your own model, local by default. WebHand has no server: requests go only to the model provider you choose.</p>
        </div>
      </header>

      <div className="space-y-6">
        <Card id="provider" title="Model server">
          <ProviderSection
            provider={draft.provider}
            onChange={(provider) => setDraft((d) => (d ? { ...d, provider } : d))}
            apiKeys={draft.apiKeys}
            onApiKeys={(apiKeys) => setDraft((d) => (d ? { ...d, apiKeys } : d))}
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
            onHelp={(topic: NonNullable<LPError['help']>) => jump(topic === 'provider' ? 'provider' : topic)}
          />
        </Card>
        <Card id="models" title="Models and generation">
          <ModelSection draft={draft} models={models} onChange={(patch) => setDraft({ ...draft, ...patch })} />
        </Card>
        <Card id="sites" title="Site permissions">
          <SitesSection />
        </Card>
        <Card id="shortcuts" title="Shortcuts">
          <ShortcutsSection />
        </Card>
        <Card id="recordings" title="Recorded workflows">
          <RecordingsSection />
        </Card>
        <Card id="schedules" title="Scheduled tasks">
          <SchedulesSection />
        </Card>
        <Card id="developer" title="Advanced features">
          <DeveloperSection draft={draft} bridgeStatus={bridgeStatus} onChange={(patch) => setDraft({ ...draft, ...patch })} />
        </Card>
        <Card id="data" title="Your data">
          <DataSection />
        </Card>
        <Card id="setup" title="Setup help">
          <SetupHelp highlight={highlight} />
        </Card>
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="mx-auto flex max-w-3xl items-center justify-end gap-3 px-6 py-3">
          {justSaved && <span className="text-emerald-700 dark:text-emerald-400">Saved</span>}
          {dirty && <span className="text-zinc-500">Unsaved changes</span>}
          <button type="button" disabled={!dirty} onClick={() => setDraft(saved)} className="rounded-md px-3 py-1.5 text-zinc-600 disabled:opacity-40 dark:text-zinc-400">
            Discard
          </button>
          <button type="button" disabled={!dirty} onClick={() => void save()} className="rounded-md bg-indigo-600 px-4 py-1.5 font-medium text-white disabled:opacity-40">
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
