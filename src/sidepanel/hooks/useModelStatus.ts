import { useCallback, useEffect, useState } from 'react';
import type { ModelStatus } from '../../agent/autoContext';
import { rpc } from '../../shared/messages';
import type { Settings } from '../../shared/settings';

/** Runner and context window of the selected model. Looked up again after each task, which may have loaded it. */
export function useModelStatus(settings: Settings | null, busy: boolean): { status: ModelStatus | null; refresh: () => void } {
  const model = settings?.defaultModel ?? '';
  const [found, setFound] = useState<{ model: string; status: ModelStatus } | null>(null);
  const refresh = useCallback(() => {
    if (!model) return;
    void rpc('models/status', { model }).then((r) => r.ok && setFound({ model, status: r.value }));
  }, [model]);
  useEffect(() => {
    if (!busy) refresh();
  }, [refresh, busy, settings?.provider.baseUrl, settings?.numCtx, settings?.numCtxAuto]);
  return { status: found?.model === model ? found.status : null, refresh };
}
