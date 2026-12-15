import { useCallback, useEffect, useRef, useState } from 'react';
import { compactHistory } from '../../agent/history';
import type { ThinkValue } from '../../providers/think';
import type { ApprovalDecision, MessagePart, UIMessage, UploadedFile } from '../../shared/chat';
import { CHAT_PORT, type PanelToWorker, type WorkerToPanel } from '../../shared/messages';
import { newId } from '../../ui/format';
import { targetWindowId } from '../targetWindow';

export type { UIMessage } from '../../shared/chat';

const STORAGE_KEY = 'panel/conversation';

interface Stored {
  messages: UIMessage[];
}

export interface InterruptedTask {
  requestId: string;
  userText: string;
  step: number;
}

/** Keep the conversation across panel close/reopen (cleared when the browser closes). */
async function load(): Promise<Stored> {
  const res = await chrome.storage.session.get(STORAGE_KEY);
  const stored = res[STORAGE_KEY] as Stored | UIMessage[] | undefined;
  const s: Stored = Array.isArray(stored) ? { messages: stored } : (stored ?? { messages: [] });
  return { messages: s.messages.map((m) => (m.pending ? { ...m, pending: false } : m)) };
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
  /** Pinned tab id (📌), else the active tab is used. */
  tabId?: number;
}

export function useChat() {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [interrupted, setInterrupted] = useState<InterruptedTask | null>(null);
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
        case 'task/interrupted':
          setInterrupted({ requestId: msg.requestId, userText: msg.userText, step: msg.step });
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
          error: { code: 'UNKNOWN', message: 'LocalPilot’s background worker restarted. If a task was cut off, you can resume it.' },
        }));
      }
      // Reconnect so the restarted worker can offer to resume the task.
      setTimeout(() => reconnect.current?.(), 300);
    });
    portRef.current = port;
    return port;
  }, [onMessage, finish]);
  const reconnect = useRef<(() => void) | null>(null);
  reconnect.current = () => void getPort();

  // Connect on open: the open port also keeps the service worker alive.
  useEffect(() => {
    getPort();
    void targetWindowId().then((id) => (windowIdRef.current = id ?? null));
    void load().then((s) => {
      setMessages(s.messages);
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
      const stored: Stored = { messages };
      void chrome.storage.session.set({ [STORAGE_KEY]: stored }).catch(() => {
        // Over the session-storage quota (screenshots): keep the newest half.
        void chrome.storage.session.set({ [STORAGE_KEY]: { messages: messages.slice(-Math.ceil(messages.length / 2)) } });
      });
    }
  }, [messages, busy, loaded]);

  // Keep-alive: a message every 20 s stops Chrome suspending the worker mid-task.
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => {
      try {
        portRef.current?.postMessage({ type: 'ping' } satisfies PanelToWorker);
      } catch {
        /* port gone: onDisconnect handles it */
      }
    }, 20_000);
    return () => clearInterval(t);
  }, [busy]);

  const post = useCallback(
    (msg: PanelToWorker) => {
      try {
        getPort().postMessage(msg);
      } catch {
        // Stale port (worker restarted between messages): reconnect once.
        portRef.current = null;
        getPort().postMessage(msg);
      }
    },
    [getPort],
  );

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
        ...(opts.tabId !== undefined ? { tabId: opts.tabId } : {}),
      };
      setInterrupted(null);
      post(msg);
    },
    [messages, post],
  );

  const answer = useCallback(
    (approvalId: string, decision: ApprovalDecision, file?: UploadedFile) => post({ type: 'approval/answer', approvalId, decision, ...(file ? { file } : {}) }),
    [post],
  );
  const answerUser = useCallback((questionId: string, text: string) => post({ type: 'user/answer', questionId, answer: text }), [post]);

  /** Resume a task cut off by a worker restart, continuing in the same reply. */
  const resume = useCallback(() => {
    const t = interrupted;
    if (!t || activeRef.current) return;
    setInterrupted(null);
    setMessages((ms) => {
      const exists = ms.some((m) => m.id === t.requestId);
      const note: MessagePart = { kind: 'text', text: '\n\n*(Resumed after an interruption.)*\n\n' };
      return exists
        ? ms.map((m) => (m.id === t.requestId ? { ...m, pending: true, error: undefined, parts: [...(m.parts ?? []), note] } : m))
        : [...ms, { id: t.requestId, role: 'assistant', content: '', parts: [note], pending: true }];
    });
    activeRef.current = t.requestId;
    setBusy(true);
    post({ type: 'task/resume', requestId: t.requestId });
  }, [interrupted, post]);

  const dismissInterrupted = useCallback(() => {
    if (interrupted) post({ type: 'task/discard', requestId: interrupted.requestId });
    setInterrupted(null);
  }, [interrupted, post]);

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

  return { messages, busy, send, stop, clear, loaded, answer, answerUser, interrupted, resume, dismissInterrupted };
}
