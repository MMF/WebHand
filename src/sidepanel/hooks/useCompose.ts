import { useEffect } from 'react';
import { COMPOSE_KEY, type ComposeRequest } from '../../background/contextMenu';
import { targetWindowId } from '../targetWindow';

/** Prompts handed over by the right-click menu (for this panel's window), consumed once. */
export function useCompose(onCompose: (req: ComposeRequest) => void, ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    let windowId: number | undefined;
    const take = async (req: ComposeRequest | undefined) => {
      if (!req || Date.now() - req.at > 60_000) return;
      windowId ??= await targetWindowId();
      if (windowId !== undefined && req.windowId !== windowId) return;
      await chrome.storage.session.remove(COMPOSE_KEY);
      onCompose(req);
    };
    void chrome.storage.session.get(COMPOSE_KEY).then((r) => take(r[COMPOSE_KEY] as ComposeRequest | undefined));
    const l = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && c[COMPOSE_KEY]?.newValue) void take(c[COMPOSE_KEY].newValue as ComposeRequest);
    };
    chrome.storage.onChanged.addListener(l);
    return () => chrome.storage.onChanged.removeListener(l);
  }, [onCompose, ready]);
}
