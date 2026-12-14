import { useCallback, useEffect, useRef, useState } from 'react';
import { compactHistory } from '../../agent/history';
import type { ThinkValue } from '../../providers/think';
import type { MessagePart, UIMessage } from '../../shared/chat';
import { CHAT_PORT, type PanelToWorker, type WorkerToPanel } from '../../shared/messages';
import { newId } from '../../ui/format';
import { targetWindowId } from '../targetWindow';

export type { UIMessage } from '../../shared/chat';

const STORAGE_KEY = 'panel/conversation';

interface Stored {
  messages: UIMessage[];
  /** Per-chat thinking level; undefined = use the settings default. */
  think?: ThinkValue;
}

/** Keep the conversation across panel close/reopen (cleared when the browser closes). */
async function load(): Promise<Stored> {
  const res = await chrome.storage.session.get(STORAGE_KEY);
  const stored = res[STORAGE_KEY] as Stored | UIMessage[] | undefined;
  const s: Stored = Array.isArray(stored) ? { messages: stored } : (stored ?? { messages: [] });
  return { ...s, messages: s.messages.map((m) => (m.pending ? { ...m, pending: false } : m)) };
}

/** Append streamed text to the last part of the same kind, or start a new part. */
function appendPart(parts: MessagePart[], kind: 'text' | 'thinking', text: string): MessagePart[] {
  const last = parts.at(-1);
  if (last && last.kind === kind) return [...parts.slice(0, -1), { kind, text: last.text + text }];
  return [...parts, { kind, text }];
}

export interface SendOptions {
  model: string;
  think?: ThinkValue;
  screenshot: boolean;
}

export function useChat() {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [think, setThink] = useState<ThinkValue | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const activeRef = useRef<string | null>(null);
  const windowIdRef = useRef<number | null>(null);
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
          patch(msg.requestId, (m) => {
            let parts = m.parts ?? [];
            if (msg.thinking) parts = appendPart(parts, 'thinking', msg.thinking);
            if (msg.content) parts = appendPart(parts, 'text', msg.content);
            return { ...m, parts };
          });
          break;
        case 'chat/context':
          // Context belongs to the user message right before the reply.
          setMessages((ms) => {
            const i = ms.findIndex((m) => m.id === msg.requestId);
            const user = i > 0 ? ms[i - 1] : undefined;
            if (!user || user.role !== 'user') return ms;
            return ms.map((m, j) => (j === i - 1 ? { ...m, context: msg.context } : m));
          });
          break;
        case 'chat/tool':
          patch(msg.requestId, (m) => {
            const parts = m.parts ?? [];
            const i = parts.findIndex((p) => p.kind === 'tool' && p.tool.id === msg.tool.id);
            const part: MessagePart = { kind: 'tool', tool: msg.tool };
            return { ...m, parts: i >= 0 ? parts.map((p, j) => (j === i ? part : p)) : [...parts, part] };
          });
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
    void targetWindowId().then((id) => (windowIdRef.current = id ?? null));
    void load().then((s) => {
      setMessages(s.messages);
      setThink(s.think);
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
    if (loaded && !busy) {
      const stored: Stored = { messages, think };
      void chrome.storage.session.set({ [STORAGE_KEY]: stored }).catch(() => {
        // Over the session-storage quota (screenshots): keep the newest half.
        void chrome.storage.session.set({ [STORAGE_KEY]: { messages: messages.slice(-Math.ceil(messages.length / 2)), think } });
      });
    }
  }, [messages, think, busy, loaded]);

  const send = useCallback(
    async (text: string, opts: SendOptions) => {
      const content = text.trim();
      if (!content || activeRef.current) return;
      const windowId = windowIdRef.current ?? (await targetWindowId());
      if (windowId === undefined) return;
      const user: UIMessage = { id: newId(), role: 'user', content };
      const reply: UIMessage = { id: newId(), role: 'assistant', content: '', parts: [], model: opts.model, think: opts.think, pending: true };

      const history = compactHistory(messages.filter((m) => !m.pending));
      setMessages((ms) => [...ms, user, reply]);
      activeRef.current = reply.id;
      setBusy(true);
      const msg: PanelToWorker = {
        type: 'chat/start',
        requestId: reply.id,
        model: opts.model,
        think: opts.think,
        windowId,
        history,
        userText: content,
        screenshot: opts.screenshot,
      };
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

  return { messages, busy, send, stop, clear, think, setThink, loaded };
}
