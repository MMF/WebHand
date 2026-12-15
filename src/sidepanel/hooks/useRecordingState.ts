import { useEffect, useState } from 'react';
import { RECORDING_KEY, type ActiveRecording } from '../../background/recorder';

/** The workflow recording in progress (session storage, written by the worker). */
export function useRecordingState(): ActiveRecording | null {
  const [rec, setRec] = useState<ActiveRecording | null>(null);
  useEffect(() => {
    void chrome.storage.session.get(RECORDING_KEY).then((r) => setRec((r[RECORDING_KEY] as ActiveRecording | undefined) ?? null));
    const l = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && c[RECORDING_KEY]) setRec((c[RECORDING_KEY].newValue as ActiveRecording | undefined) ?? null);
    };
    chrome.storage.onChanged.addListener(l);
    return () => chrome.storage.onChanged.removeListener(l);
  }, []);
  return rec;
}
