import { useEffect, useRef, useState } from 'react';
import type { LPError } from '../../shared/errors';
import { rpc } from '../../shared/messages';
import type { ModelInfo } from '../../providers/types';
import { isLocalUrl, presetById, presetFor, PRESETS } from '../../providers/presets';
import type { ProviderConfig } from '../../shared/settings';
import { ErrorCallout } from '../../ui/ErrorCallout';
import { formatBytes } from '../../ui/format';
import { Field, input } from '../ui';

const CAP_STYLE: Record<string, string> = {
  tools: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  vision: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
  thinking: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
};

interface Props {
  provider: ProviderConfig;
  onChange: (p: ProviderConfig) => void;
  models: ModelInfo[];
  /** `final` is false while capabilities are still being fetched. */
  onModels: (m: ModelInfo[], final: boolean) => void;
  onHelp: (topic: NonNullable<LPError['help']>) => void;
  apiKeys: Record<string, string>;
  onApiKeys: (keys: Record<string, string>) => void;
}

export function ProviderSection({ provider, onChange, models, onModels, onHelp, apiKeys, onApiKeys }: Props) {
  const [status, setStatus] = useState<'idle' | 'testing' | 'ok'>('idle');
  const [error, setError] = useState<LPError | null>(null);

  // Test with the saved settings when the page opens, so models and errors show at once.
  const autoTested = useRef(false);
  useEffect(() => {
    if (autoTested.current) return;
    autoTested.current = true;
    void test();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  const preset = presetFor(provider);
  const local = preset.local || (preset.id === 'custom' && isLocalUrl(provider.baseUrl));
  const setPreset = (id: string) => {
    const next = presetById(id);
    if (!next || next.id === preset.id) return;
    // Each provider keeps its own key.
    const keys = { ...apiKeys, [preset.id]: provider.apiKey };
    onApiKeys(keys);
    onChange({ type: next.type, baseUrl: next.baseUrl, apiKey: keys[next.id] ?? '', preset: next.id });
    setStatus('idle');
    setError(null);
    onModels([], true);
  };

  // Results of a test for another provider (switched meanwhile) or an older test are dropped.
  const current = useRef(provider);
  current.current = provider;
  const runs = useRef(0);
  const test = async () => {
    const tested = provider;
    const run = ++runs.current;
    const stale = () => {
      if (run !== runs.current) return true; // a newer test owns the status
      const changed = current.current.baseUrl !== tested.baseUrl || current.current.type !== tested.type || current.current.apiKey !== tested.apiKey;
      if (changed) setStatus('idle');
      return changed;
    };
    setStatus('testing');
    setError(null);
    const res = await rpc('models/list', { provider });
    if (stale()) return;
    if (!res.ok) {
      setStatus('idle');
      setError(res.error);
      onModels([], true);
      return;
    }
    setStatus('ok');
    const describe = provider.type === 'ollama' && res.value.length > 0;
    onModels(res.value, !describe);
    // Fetch capabilities (Ollama) in the background, a few at a time.
    if (provider.type === 'ollama') {
      const out = [...res.value];
      for (let i = 0; i < out.length; i += 4) {
        const batch = await Promise.all(
          out.slice(i, i + 4).map((m) => rpc('models/describe', { provider, model: m.id })),
        );
        if (stale()) return;
        batch.forEach((r, j) => {
          const cur = out[i + j];
          if (r.ok && cur) out[i + j] = { ...cur, ...r.value, sizeBytes: cur.sizeBytes };
        });
        onModels([...out], i + 4 >= out.length);
      }
    }
  };

  return (
    <div className="space-y-4">
      <Field label="Provider" hint="Ollama on this computer is the default. Hosted APIs need an API key.">
        <select
          className={input}
          aria-label="Provider"
          value={preset.id}
          onChange={(e) => setPreset(e.target.value)}
        >
          <optgroup label="On this computer">
            {PRESETS.filter((p) => p.local).map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Hosted APIs (page content is sent to the provider)">
            {PRESETS.filter((p) => !p.local).map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </optgroup>
        </select>
      </Field>

      {!local && (
        <div role="note" data-testid="cloud-notice" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <b>Not local.</b> With {preset.id === 'custom' ? 'this server' : preset.label}, your messages, page outlines and screenshots are sent to that
          provider and handled under its terms and privacy policy. Requests go straight from your browser to the provider; WebHand has no server.
          Usage is billed to your account there.
        </div>
      )}

      <Field label="Base URL" hint={preset.hint ?? (provider.type === 'ollama' ? 'Default http://localhost:11434' : `Default ${preset.baseUrl}`)}>
        <input className={input} value={provider.baseUrl} spellCheck={false} onChange={(e) => onChange({ ...provider, baseUrl: e.target.value })} />
      </Field>

      {provider.type !== 'ollama' && (
        <Field
          label="API key"
          hint={
            preset.needsKey
              ? 'Stored only in this browser (chrome.storage.local), sent only to this provider.'
              : 'Optional. Most local servers ignore it. Stored only in this browser.'
          }
        >
          <div className="flex items-center gap-2">
            <input
              className={input}
              type="password"
              autoComplete="off"
              aria-label="API key"
              placeholder={preset.needsKey ? 'Paste your API key' : ''}
              value={provider.apiKey}
              onChange={(e) => onChange({ ...provider, apiKey: e.target.value })}
            />
            {preset.keyUrl && (
              <a href={preset.keyUrl} target="_blank" rel="noreferrer" className="shrink-0 text-indigo-700 hover:underline dark:text-indigo-300">
                Get a key ↗
              </a>
            )}
          </div>
        </Field>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void test()}
          disabled={status === 'testing'}
          className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          {status === 'testing' ? 'Testing…' : 'Test connection'}
        </button>
        {status === 'ok' && (
          <span className="text-emerald-700 dark:text-emerald-400">
            Connected · {models.length} model{models.length === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {error && <ErrorCallout error={error} inOptions onHelp={onHelp} />}

      {status === 'ok' && models.length > 0 && (
        <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {models.map((m) => (
            <li key={m.id} className="flex items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{m.id}</span>
              {m.capabilities
                ?.filter((c) => CAP_STYLE[c])
                .map((c) => (
                  <span key={c} className={`rounded px-1.5 py-px text-[11px] ${CAP_STYLE[c]}`}>
                    {c}
                  </span>
                ))}
              <span className="w-36 text-right text-[11px] text-zinc-500">
                {[m.parameterSize, formatBytes(m.sizeBytes), m.contextLength ? `${Math.round(m.contextLength / 1024)}K ctx` : ''].filter(Boolean).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {status === 'ok' && !models.length && (
        <p className="text-zinc-500">
          {provider.type === 'ollama' ? (
            <>
              Connected, but no models are installed. Try <code className="font-mono">ollama pull qwen3:8b</code>.
            </>
          ) : (
            'Connected, but the server lists no chat models.'
          )}
        </p>
      )}
    </div>
  );
}
