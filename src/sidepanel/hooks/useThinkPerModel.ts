import { useCallback, useEffect, useState } from 'react';
import { isThinkValue, type ThinkValue } from '../../providers/think';

const KEY = 'thinkByModel';

/** The thinking level last chosen for each model, remembered across chats and restarts. */
export function useThinkPerModel(model: string) {
  const [byModel, setByModel] = useState<Record<string, ThinkValue>>({});

  useEffect(() => {
    void chrome.storage.local.get(KEY).then((r) => {
      const raw = (r[KEY] ?? {}) as Record<string, unknown>;
      setByModel(Object.fromEntries(Object.entries(raw).filter(([, v]) => isThinkValue(v))) as Record<string, ThinkValue>);
    });
  }, []);

  const set = useCallback(
    (v: ThinkValue) => {
      if (!model) return;
      setByModel((cur) => {
        const next = { ...cur, [model]: v };
        void chrome.storage.local.set({ [KEY]: next });
        return next;
      });
    },
    [model],
  );

  return [model ? byModel[model] : undefined, set] as const;
}
