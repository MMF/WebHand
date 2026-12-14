import { useCallback, useEffect, useRef, useState } from 'react';
import type { LPError } from '../../shared/errors';
import { CHAT_PORT, type PanelToWorker, type WorkerToPanel } from '../../shared/messages';
import type { ChatMessage, ChatStats } from '../../providers/types';
import { newId } from '../../ui/format';

export interface UIMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  model?: string;
  stats?: ChatStats;
  error?: LPError;
  pending?: boolean;
}

const STORAGE_KEY = 'panel/conversation';
const SYSTEM_PROMPT =
  'You are LocalPilot, a helpful assistant running entirely on the user’s own machine. ' +
  'Answer concisely. Use Markdown when it helps readability.';

/** Keep the conversation across panel close/reopen (cleared when the browser closes). */
async function loadConversation(): Promise<UIMessage[]> {
  const res = await chrome.storage.session.get(STORAGE_KEY);
  const stored = res[STORAGE_KEY] as UIMessage[] | undefined;
  return (stored ?? []).map((m) => (m.pending ? { ...m, pending: false } : m));
}

export function useChat() {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const activeRef = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);

  const patch = useCallback((id: string, fn: (m: UIMessage) => UIMessage) => {
    setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m)));
  }, []);

  const finish = useCallback(
    (id: string, fn: (m: UIMessage) => UIMessage) => {
      patch(id, (m) => ({ ...fn(m), pending: false }));
      if (activeRef.current === id) {
        activeRef.current = null;
        setBusy(false);
      }
    },
    [patch],
  );

  const onMessage = useCallback(
    (msg: WorkerToPanel) => {
      switch (msg.type) {
        case 'chat/delta':
          patch(msg.requestId, (m) => ({
            ...m,
            content: m.content + (msg.content ?? ''),
            thinking: msg.thinking ? (m.thinking ?? '') + msg.thinking : m.thinking,
          }));
          break;
        case 'chat/done':
          finish(msg.requestId, (m) => ({ ...m, stats: msg.stats }));
          break;
        case 'chat/error':
          finish(msg.requestId, (m) => ({ ...m, error: msg.error }));
          break;
        case 'killed': {
          const id = activeRef.current;
          if (id) finish(id, (m) => ({ ...m, error: { code: 'ABORTED', message: 'Stopped.' } }));
          break;
        }
      }
    },
    [patch, finish],
  );

  const getPort = useCallback((): chrome.runtime.Port => {
    if (portRef.current) return portRef.current;
    const port = chrome.runtime.connect({ name: CHAT_PORT });
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      portRef.current = null;
      const id = activeRef.current;
      if (id) {
        finish(id, (m) => ({
          ...m,
          error: { code: 'UNKNOWN', message: 'The background worker restarted. Please resend.' },
        }));
      }
    });
    portRef.current = port;
    return port;
  }, [onMessage, finish]);

  // Connect on open: the open port also keeps the service worker alive.
  useEffect(() => {
    getPort();
    void loadConversation().then((ms) => {
      setMessages(ms);
      setLoaded(true);
    });
    return () => {
      // disconnect() doesn't fire our own onDisconnect, so clear the ref by hand.
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, [getPort]);

  // Persist when not mid-stream (avoids a storage write per token).
  useEffect(() => {
    if (loaded && !busy) void chrome.storage.session.set({ [STORAGE_KEY]: messages });
  }, [messages, busy, loaded]);

  const send = useCallback(
    (text: string, model: string) => {
      const content = text.trim();
      if (!content || activeRef.current) return;
      const user: UIMessage = { id: newId(), role: 'user', content };
      const reply: UIMessage = { id: newId(), role: 'assistant', content: '', model, pending: true };

      const history: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }];
      for (const m of [...messages, user]) {
        if (m.error || (m.role === 'assistant' && !m.content)) continue;
        history.push({ role: m.role, content: m.content });
      }

      setMessages((ms) => [...ms, user, reply]);
      activeRef.current = reply.id;
      setBusy(true);
      const msg: PanelToWorker = { type: 'chat/start', requestId: reply.id, model, messages: history };
      try {
        getPort().postMessage(msg);
      } catch {
        // Stale port (worker restarted between messages): reconnect once.
        portRef.current = null;
        getPort().postMessage(msg);
      }
    },
    [messages, getPort],
  );

  const stop = useCallback(() => {
    const id = activeRef.current;
    if (!id) return;
    const msg: PanelToWorker = { type: 'chat/stop', requestId: id };
    portRef.current?.postMessage(msg);
  }, []);

  const clear = useCallback(() => {
    stop();
    setMessages([]);
  }, [stop]);

  return { messages, busy, send, stop, clear };
}
