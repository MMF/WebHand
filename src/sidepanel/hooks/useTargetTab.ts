import { useCallback, useEffect, useState } from 'react';
import { targetWindowId } from '../targetWindow';

export interface TabView {
  id: number;
  title: string;
  url: string;
  favIconUrl?: string;
}

const toView = (t: chrome.tabs.Tab | undefined | null): TabView | null =>
  t?.id !== undefined ? { id: t.id, title: t.title ?? '', url: t.url ?? '', favIconUrl: t.favIconUrl } : null;

/**
 * The tab the agent works on: the pinned tab (📌) if any, else the active tab of this
 * panel's window, kept current as the user switches tabs. The pin is per window and
 * survives closing the panel (session storage).
 */
export function useTargetTab() {
  const [active, setActive] = useState<TabView | null>(null);
  const [pinned, setPinned] = useState<TabView | null>(null);
  const [windowId, setWindowId] = useState<number | undefined>(undefined);
  const pinKey = windowId !== undefined ? `panel/pin/${windowId}` : null;

  useEffect(() => {
    void targetWindowId().then(setWindowId);
  }, []);

  useEffect(() => {
    if (windowId === undefined) return;
    const refresh = async () => {
      const [t] = await chrome.tabs.query({ active: true, windowId });
      setActive(toView(t));
    };
    void refresh();
    void chrome.storage.session.get(`panel/pin/${windowId}`).then(async (r) => {
      const id = r[`panel/pin/${windowId}`] as number | undefined;
      if (id !== undefined) setPinned(toView(await chrome.tabs.get(id).catch(() => null)));
    });
    const onActivated = (info: chrome.tabs.OnActivatedInfo) => {
      if (info.windowId === windowId) void refresh();
    };
    const onUpdated = (id: number, change: chrome.tabs.OnUpdatedInfo, t: chrome.tabs.Tab) => {
      if (!(change.title || change.url || change.status || change.favIconUrl)) return;
      if (t.active && t.windowId === windowId) void refresh();
      setPinned((p) => (p?.id === id ? toView(t) : p));
    };
    const onRemoved = (id: number) => setPinned((p) => (p?.id === id ? null : p));
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };
  }, [windowId]);

  const togglePin = useCallback(() => {
    if (!pinKey) return;
    setPinned((p) => {
      const next = p ? null : active;
      if (next) void chrome.storage.session.set({ [pinKey]: next.id });
      else void chrome.storage.session.remove(pinKey);
      return next;
    });
  }, [pinKey, active]);

  return { tab: pinned ?? active, pinned, active, togglePin };
}
