import { useEffect, useState } from 'react';
import { targetWindowId } from '../targetWindow';

export interface ActiveTab {
  id: number;
  title: string;
  url: string;
  favIconUrl?: string;
}

/** The active tab in this side panel's window, kept current as the user switches tabs. */
export function useActiveTab(): ActiveTab | null {
  const [tab, setTab] = useState<ActiveTab | null>(null);
  useEffect(() => {
    let windowId: number | undefined;
    const refresh = async () => {
      windowId ??= await targetWindowId();
      const [t] = await chrome.tabs.query({ active: true, windowId });
      setTab(t?.id ? { id: t.id, title: t.title ?? '', url: t.url ?? '', favIconUrl: t.favIconUrl } : null);
    };
    void refresh();
    const onActivated = (info: chrome.tabs.OnActivatedInfo) => {
      if (info.windowId === windowId) void refresh();
    };
    const onUpdated = (_id: number, change: chrome.tabs.OnUpdatedInfo, t: chrome.tabs.Tab) => {
      if (t.active && t.windowId === windowId && (change.title || change.url || change.status)) void refresh();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);
  return tab;
}
