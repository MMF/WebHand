import { useCallback, useEffect, useRef, useState } from 'react';
import { compactHistory } from '../../agent/history';
import type { ThinkValue } from '../../providers/think';
import type { ApprovalDecision, MessagePart, UIMessage, UploadedFile } from '../../shared/chat';
import { applyWorkerEvent } from '../../shared/chatReducer';
import { saveConversation, type Conversation } from '../../shared/historyStore';
import { CHAT_PORT, type PanelToWorker, type WorkerToPanel } from '../../shared/messages';
import type { ActiveRecording } from '../../background/recorder';
import { newId } from '../../ui/format';
import { targetWindowId } from '../targetWindow';

export type { UIMessage } from '../../shared/chat';

const STORAGE_KEY = 'panel/conversation';

interface Stored {
  messages: UIMessage[];
  /** History id of this conversation. */
  id?: string;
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
  return { messages: s.messages.map((m) => (m.pending ? { ...m, pending: false } : m)), id: s.id };
}

export interface SendOptions {
  model: string;
  think?: ThinkValue;
  screenshot: boolean;
  /** Pinned tab id (📌), else the active tab is used. */
  tabId?: number;
  /** Page Q&A (no actions) or act. */
  mode?: 'act' | 'ask';
  /** Sent through a "/" shortcut: its name (text is the expanded prompt). */
  shortcut?: string;
  /** Extra images (context menu → image). */
  images?: string[];
}

export function useChat() {
  const [messages, setMessages] = useState<UIMessage[]>([]);
  const [interrupted, setInterrupted] = useState<InterruptedTask | null>(null);
  const [loaded, setLoaded] = useState(false);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const activeRef = useRef<string | null>(null);
  const windowIdRef = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const convId = useRef<string>(newId());
  const [recorded, setRecorded] = useState<ActiveRecording | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);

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
        case 'chat/context':
        case 'chat/tool':
        case 'task/injection':
        case 'task/tabs':
          setMessages((ms) => applyWorkerEvent(ms, msg));
          break;
        case 'chat/done':
          finish(msg.requestId, (m) => ({ ...m, stats: msg.stats }));
          break;
        case 'chat/error':
          finish(msg.requestId, (m) => ({ ...m, error: msg.error }));
          break;
        case 'record/stopped':
          setRecorded(msg.recording);
          break;
        case 'record/error':
          setRecordError(msg.message);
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
          error: { code: 'UNKNOWN', message: 'WebHand’s background worker restarted. If a task was cut off, you can resume it.' },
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
      if (s.id) convId.current = s.id;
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
      const stored: Stored = { messages, id: convId.current };
      // Every finished turn is saved to the searchable history (IndexedDB).
      if (messages.length) void saveConversation({ id: convId.current, messages, source: 'chat' }).catch(() => {});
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
      const user: UIMessage = { id: newId(), role: 'user', content, ...(opts.shortcut ? { shortcut: opts.shortcut } : {}), ...(opts.mode === 'ask' ? { mode: 'ask' } : {}) };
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
        ...(opts.mode ? { mode: opts.mode } : {}),
        ...(opts.images?.length ? { images: opts.images } : {}),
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

  const answerDialog = useCallback((tabId: number, at: number, accept: boolean, text?: string) => post({ type: 'dialog/answer', tabId, at, accept, ...(text !== undefined ? { text } : {}) }), [post]);

  /** Close the tabs a finished task left open; the worker answers with what really closed. */
  const closeTabs = useCallback((requestId: string) => post({ type: 'tabs/close', requestId }), [post]);
  const keepTabs = useCallback((requestId: string) => patch(requestId, (m) => (m.openedTabs ? { ...m, openedTabs: { ...m.openedTabs, kept: true } } : m)), [patch]);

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
    convId.current = newId();
  }, [stop]);

  /** Continue a conversation from history. */
  const open = useCallback(
    (c: Conversation) => {
      if (activeRef.current) return;
      convId.current = c.id;
      setMessages(c.messages.map((m) => ({ ...m, pending: false })));
    },
    [],
  );

  const startRecording = useCallback(
    (tabId: number) => {
      setRecorded(null);
      setRecordError(null);
      post({ type: 'record/start', tabId });
    },
    [post],
  );
  const stopRecording = useCallback(() => post({ type: 'record/stop' }), [post]);

  return {
    messages,
    busy,
    send,
    stop,
    clear,
    open,
    conversationId: convId.current,
    loaded,
    answer,
    answerUser,
    answerDialog,
    closeTabs,
    keepTabs,
    interrupted,
    resume,
    dismissInterrupted,
    startRecording,
    stopRecording,
    recorded,
    clearRecorded: () => setRecorded(null),
    recordError,
  };
}
