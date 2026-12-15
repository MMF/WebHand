import type { ChatMessage } from '../providers/types';
import type { Evidence } from './claimGuard';
import type { TurnInput } from './loop';

/**
 * The running task, saved after every step so it can resume if Chrome suspends the
 * service worker mid-task. Kept in session storage (cleared when the browser closes).
 * Images are dropped to stay within quota; the next step re-reads the page anyway.
 */
export interface TaskState {
  requestId: string;
  input: TurnInput;
  messages: ChatMessage[];
  /** Where the user's request is in `messages`: trimming keeps it. */
  requestIndex?: number;
  step: number;
  tabId: number | null;
  /** What tool results have proved so far (claimGuard). */
  evidence?: Evidence;
  /** Ids of tool results that carry a full page outline (for compaction). */
  pageStateIds: string[];
  /** Compact one-line versions of tool results, by tool-call id. */
  summaries: [string, string][];
  /** The notes tool's scratchpad (survives context trimming). */
  notes?: string[];
  status: 'running' | 'interrupted';
  updatedAt: number;
}

const KEY = 'agent/task';

export const taskStore = {
  async save(state: Omit<TaskState, 'updatedAt' | 'status'>): Promise<void> {
    const messages = state.messages.map((m) => (m.images?.length ? { ...m, images: undefined, content: `${m.content}\n(image omitted)` } : m));
    const value: TaskState = { ...state, messages, status: 'running', updatedAt: Date.now() };
    await chrome.storage.session.set({ [KEY]: value }).catch(() => {});
  },
  async load(): Promise<TaskState | null> {
    return ((await chrome.storage.session.get(KEY))[KEY] as TaskState | undefined) ?? null;
  },
  async clear(requestId?: string): Promise<void> {
    if (requestId) {
      const cur = await taskStore.load();
      if (cur && cur.requestId !== requestId) return;
    }
    await chrome.storage.session.remove(KEY);
  },
  /** Called when the worker starts: a task still marked running was cut off. */
  async markInterrupted(): Promise<TaskState | null> {
    const cur = await taskStore.load();
    if (!cur) return null;
    if (cur.status === 'running') {
      cur.status = 'interrupted';
      await chrome.storage.session.set({ [KEY]: cur });
    }
    return cur;
  },
};
