import { useEffect, useState } from 'react';
import { dialogTab, type DialogRecord, type PageDialog } from '../../shared/dialogs';

export type OpenDialog = PageDialog & { tabId: number };

/** JavaScript dialogs that freeze a tab WebHand works in, as the worker recorded them. */
export function useOpenDialogs(): OpenDialog[] {
  const [open, setOpen] = useState<OpenDialog[]>([]);
  useEffect(() => {
    const read = () =>
      void chrome.storage.session.get(null).then((all) =>
        setOpen(
          Object.entries(all).flatMap(([key, value]) => {
            const tabId = dialogTab(key);
            const dialog = (value as DialogRecord | undefined)?.open;
            return tabId !== null && dialog ? [{ ...dialog, tabId }] : [];
          }),
        ),
      );
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && Object.keys(changes).some((k) => dialogTab(k) !== null)) read();
    };
    chrome.storage.onChanged.addListener(onChanged);
    read();
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);
  return open;
}
