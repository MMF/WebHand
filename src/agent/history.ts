import type { ChatMessage } from '../providers/types';
import { RETRY, type UIMessage } from '../shared/chat';

/**
 * Earlier turns, compacted for the model: only the newest message carries a full page
 * outline / screenshot (added by the worker). Older turns keep a one-line note of the page
 * they were about and of the tools used, so context stays within num_ctx.
 */
export function compactHistory(messages: UIMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      const note = m.context ? `\n\n[Asked while on: ${m.context.title || m.context.url} — ${m.context.url}]` : '';
      out.push({ role: 'user', content: `${m.content}${note}` });
      continue;
    }
    const text = (m.parts ?? [])
      .filter((p): p is { kind: 'text'; text: string } => p.kind === 'text')
      .map((p) => p.text)
      .join('')
      .trim();
    const parts = m.parts ?? [];
    const tools = parts.flatMap((p) => (p.kind === 'tool' && p.tool.name !== 'done' && p.tool.name !== RETRY ? [p.tool.summary ?? p.tool.name] : []));
    // A finished task's done card is its answer.
    const final = parts.flatMap((p) => (p.kind === 'tool' && p.tool.final ? [`${p.tool.final.summary}${p.tool.final.result ? `\n\n${p.tool.final.result}` : ''}`] : []));
    const note = `${final.length ? `${text ? '\n\n' : ''}${final.join('\n')}` : ''}${tools.length ? `\n\n[Tools used: ${tools.join(' ')}]` : ''}`;
    if (!text && !note) {
      // Keep user/assistant alternation: an empty or failed reply still gets a placeholder.
      out.push({ role: 'assistant', content: m.error ? '(no answer: the request failed or was stopped)' : '(no answer)' });
      continue;
    }
    out.push({ role: 'assistant', content: `${text}${note}` });
  }
  return out;
}
