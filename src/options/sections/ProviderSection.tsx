import { useEffect, useRef, useState } from 'react';
import type { LPError } from '../../shared/errors';
import { rpc } from '../../shared/messages';
import type { ModelInfo } from '../../providers/types';
import { DEFAULT_BASE_URLS, type ProviderConfig, type ProviderType } from '../../shared/settings';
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
}

export function ProviderSection({ provider, onChange, models, onModels, onHelp }: Props) {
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

  const setType = (type: ProviderType) => {
    // Swap the URL only if it's still the other provider's default.
    const baseUrl = Object.values(DEFAULT_BASE_URLS).includes(provider.baseUrl)
      ? DEFAULT_BASE_URLS[type]
      : provider.baseUrl;
    onChange({ ...provider, type, baseUrl });
  };

  const test = async () => {
    setStatus('testing');
    setError(null);
    const res = await rpc('models/list', { provider });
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
      <Field label="Provider">
        <div className="inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
          {(
            [
              ['ollama', 'Ollama'],
              ['openai', 'OpenAI-compatible'],
            ] as const
          ).map(([t, label]) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`rounded px-3 py-1 ${provider.type === t ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : ''}`}
            >
              {label}
            </button>
          ))}
        </div>
      </Field>

      <Field
        label="Base URL"
        hint={provider.type === 'ollama' ? 'Default http://localhost:11434' : 'LM Studio, llama.cpp server, vLLM… e.g. http://localhost:1234/v1'}
      >
        <input
          className={input}
          value={provider.baseUrl}
          spellCheck={false}
          onChange={(e) => onChange({ ...provider, baseUrl: e.target.value })}
        />
      </Field>

      {provider.type === 'openai' && (
        <Field label="API key" hint="Optional. Most local servers ignore it. Stored only in this browser.">
          <input
            className={input}
            type="password"
            autoComplete="off"
            value={provider.apiKey}
            onChange={(e) => onChange({ ...provider, apiKey: e.target.value })}
          />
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
          Connected, but no models are installed. Try <code className="font-mono">ollama pull qwen3:8b</code>.
        </p>
      )}
    </div>
  );
}
