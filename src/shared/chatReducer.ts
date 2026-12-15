import type { MessagePart, UIMessage } from './chat';
import type { WorkerToPanel } from './messages';

/** Append streamed text to the last part of the same kind, or start a new part. */
export function appendPart(parts: MessagePart[], kind: 'text' | 'thinking', text: string): MessagePart[] {
  const last = parts.at(-1);
  if (last && last.kind === kind) return [...parts.slice(0, -1), { kind, text: last.text + text }];
  return [...parts, { kind, text }];
}

/**
 * Apply one worker event to the conversation. Shared by the side panel and by scheduled
 * runs in the background (which save the same conversation shape to history).
 */
export function applyWorkerEvent(ms: UIMessage[], msg: WorkerToPanel): UIMessage[] {
  const patch = (id: string, fn: (m: UIMessage) => UIMessage) => ms.map((m) => (m.id === id ? fn(m) : m));
  switch (msg.type) {
    case 'chat/delta':
      return patch(msg.requestId, (m) => {
        let parts = m.parts ?? [];
        if (msg.thinking) parts = appendPart(parts, 'thinking', msg.thinking);
        if (msg.content) parts = appendPart(parts, 'text', msg.content);
        return { ...m, parts };
      });
    case 'chat/context': {
      // Context belongs to the user message right before the reply.
      const i = ms.findIndex((m) => m.id === msg.requestId);
      const user = i > 0 ? ms[i - 1] : undefined;
      if (!user || user.role !== 'user') return ms;
      return ms.map((m, j) => (j === i - 1 ? { ...m, context: msg.context } : m));
    }
    case 'chat/tool':
      return patch(msg.requestId, (m) => {
        const parts = m.parts ?? [];
        const i = parts.findIndex((p) => p.kind === 'tool' && p.tool.id === msg.tool.id);
        const part: MessagePart = { kind: 'tool', tool: msg.tool };
        return { ...m, parts: i >= 0 ? parts.map((p, j) => (j === i ? part : p)) : [...parts, part] };
      });
    case 'chat/done':
      return patch(msg.requestId, (m) => ({ ...m, stats: msg.stats, pending: false }));
    case 'chat/error':
      return patch(msg.requestId, (m) => ({ ...m, error: msg.error, pending: false }));
    case 'task/injection':
      return patch(msg.requestId, (m) => ({ ...m, injection: { site: msg.site, text: msg.text } }));
    case 'task/tabs':
      return patch(msg.requestId, (m) => ({ ...m, openedTabs: { open: msg.open, ...(msg.closed !== undefined ? { closed: msg.closed } : {}) } }));
    default:
      return ms;
  }
}

/** Plain text of a conversation (for search and titles). */
export function messageText(m: UIMessage): string {
  if (m.role === 'user') return m.content;
  const parts = (m.parts ?? []).map((p) => (p.kind === 'text' ? p.text : p.kind === 'tool' ? (p.tool.final?.summary ?? p.tool.summary ?? '') : '')).filter(Boolean);
  return parts.join('\n');
}
