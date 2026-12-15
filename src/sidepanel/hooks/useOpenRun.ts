import { useEffect } from 'react';
import { getConversation, type Conversation } from '../../shared/historyStore';
import { OPEN_RUN_KEY, type OpenRunRequest } from '../../shared/openRun';
import { targetWindowId } from '../targetWindow';

/** Conversations to open because the user clicked a scheduled run's notification. Waits until `ready`. */
export function useOpenRun(onOpen: (c: Conversation) => void, ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const open = async (id: string) => {
      const c = await getConversation(id);
      if (c) onOpen(c);
    };
    // A window opened just for this run (?run=id).
    const url = new URL(location.href);
    const run = url.searchParams.get('run');
    if (run) {
      url.searchParams.delete('run');
      history.replaceState(null, '', url);
      void open(run);
    }
    const take = async (req: OpenRunRequest | undefined) => {
      if (!req || Date.now() - req.at > 60_000 || req.windowId !== (await targetWindowId())) return;
      await chrome.storage.session.remove(OPEN_RUN_KEY);
      await open(req.conversationId);
    };
    void chrome.storage.session.get(OPEN_RUN_KEY).then((r) => take(r[OPEN_RUN_KEY] as OpenRunRequest | undefined));
    const l = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && c[OPEN_RUN_KEY]?.newValue) void take(c[OPEN_RUN_KEY].newValue as OpenRunRequest);
    };
    chrome.storage.onChanged.addListener(l);
    return () => chrome.storage.onChanged.removeListener(l);
  }, [onOpen, ready]);
}
