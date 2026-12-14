import { useCallback, useEffect, useState } from 'react';
import type { LPError } from '../../shared/errors';
import { rpc } from '../../shared/messages';
import type { ModelInfo } from '../../providers/types';
import { getSettings, onSettingsChanged, saveSettings, type Settings } from '../../shared/settings';

export function useModels() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [error, setError] = useState<LPError | null>(null);
  const [loading, setLoading] = useState(true);
  /** Capabilities + thinking levels of the selected model (from /api/show). */
  const [info, setInfo] = useState<ModelInfo | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const res = await rpc('models/list', {});
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      setModels([]);
      return;
    }
    setError(null);
    setModels(res.value);
    // First run: pick a model so the user can start typing immediately.
    const s = await getSettings();
    if (res.value.length && !res.value.some((m) => m.id === s.defaultModel)) {
      const first = res.value[0];
      if (first && !s.defaultModel) await saveSettings({ defaultModel: first.id });
    }
  }, []);

  useEffect(() => {
    void getSettings().then(setSettings);
    void refresh();
    let lastProvider = '';
    return onSettingsChanged((s) => {
      setSettings(s);
      const key = JSON.stringify(s.provider);
      if (lastProvider && key !== lastProvider) void refresh();
      lastProvider = key;
    });
  }, [refresh]);

  const model = settings?.defaultModel ?? '';
  useEffect(() => {
    if (!model) return setInfo(null);
    let live = true;
    setInfo(null);
    void rpc('models/describe', { model }).then((r) => {
      if (live) setInfo(r.ok ? r.value : { id: model });
    });
    return () => {
      live = false;
    };
  }, [model, settings?.provider.baseUrl]);

  const selectModel = useCallback((id: string) => void saveSettings({ defaultModel: id }), []);

  return { settings, models, info, error, loading, refresh, selectModel };
}
