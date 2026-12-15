import type { UIMessage } from './chat';
import { messageText } from './chatReducer';
import { dbAll, dbClear, dbDelete, dbGet, dbPut } from './db';

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: UIMessage[];
  /** Where it came from: the side panel, or a scheduled task. */
  source: 'chat' | 'schedule';
  /** Scheduled task name, for source = schedule. */
  scheduleName?: string;
  scheduleId?: string;
  /** How the scheduled run went, with the first line of its answer. */
  outcome?: { status?: 'ok' | 'error' | 'needs-you'; answer: string };
}

export const HISTORY_CHANGED = 'history/changed';

export function titleFor(messages: UIMessage[]): string {
  const first = messages.find((m) => m.role === 'user');
  const t = (first?.shortcut ? `/${first.shortcut}` : (first?.content ?? '')).replace(/\s+/g, ' ').trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t || 'Untitled chat';
}

/** Screenshots are big: history keeps the small thumbnails only. */
function slim(messages: UIMessage[]): UIMessage[] {
  return messages.map((m) => (m.context?.screenshot && m.context.screenshot.length > 60_000 ? { ...m, context: { ...m.context, screenshot: undefined } } : m));
}

export async function saveConversation(c: Omit<Conversation, 'title' | 'createdAt' | 'updatedAt'> & Partial<Pick<Conversation, 'createdAt'>>): Promise<void> {
  if (!c.messages.length) return;
  const prev = await dbGet<Conversation>('conversations', c.id);
  await dbPut<Conversation>('conversations', {
    ...c,
    // A scheduled run that is opened or continued in the panel stays one of its schedule's runs.
    ...(prev?.source === 'schedule' ? { source: prev.source, scheduleName: prev.scheduleName, scheduleId: prev.scheduleId, outcome: prev.outcome } : {}),
    messages: slim(c.messages),
    title: titleFor(c.messages),
    createdAt: prev?.createdAt ?? c.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  });
  void chrome.runtime.sendMessage({ type: HISTORY_CHANGED }).catch(() => {});
}

export const getConversation = (id: string) => dbGet<Conversation>('conversations', id);
export const deleteConversation = (id: string) => dbDelete('conversations', id);
export const clearHistory = () => dbClear('conversations');

/** Newest first; query matches title and message text (all words, any order, case-insensitive). */
export async function listConversations(query = ''): Promise<Conversation[]> {
  const all = (await dbAll<Conversation>('conversations')).sort((a, b) => b.updatedAt - a.updatedAt);
  return filterConversations(all, query);
}

export function filterConversations(all: Conversation[], query: string): Conversation[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  return all.filter((c) => {
    const hay = `${c.title}\n${c.scheduleName ?? ''}\n${c.messages.map(messageText).join('\n')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export interface ScheduleRuns {
  key: string;
  name: string;
  /** Newest first. */
  runs: Conversation[];
}

/** History as it is listed: chats one by one, the runs of each schedule together where its newest one is. */
export function groupRuns(list: readonly Conversation[]): (Conversation | ScheduleRuns)[] {
  const out: (Conversation | ScheduleRuns)[] = [];
  const groups = new Map<string, ScheduleRuns>();
  for (const c of list) {
    if (c.source !== 'schedule') {
      out.push(c);
      continue;
    }
    // Runs saved before schedules had ids in history carry it in their own id.
    const key = c.scheduleId ?? /^sched-(.+)-\d+$/.exec(c.id)?.[1] ?? c.scheduleName ?? c.id;
    const group = groups.get(key);
    if (group) group.runs.push(c);
    else {
      const made = { key, name: c.scheduleName ?? c.title, runs: [c] };
      groups.set(key, made);
      out.push(made);
    }
  }
  for (const g of groups.values()) g.runs.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

/** One line for a run: what it answered. */
export function runLine(c: Conversation): string {
  if (c.outcome) return c.outcome.answer;
  const last = c.messages.at(-1);
  const final = last?.parts?.flatMap((p) => (p.kind === 'tool' && p.tool.final ? [p.tool.final] : [])).at(-1);
  return last?.error?.message ?? ((final?.result || final?.summary || (last && messageText(last)) || '').trim().split('\n')[0] as string);
}

/** Markdown export: the conversation as you saw it (thinking left out). */
export function toMarkdown(c: Conversation): string {
  const out = [`# ${c.title}`, '', `*${new Date(c.createdAt).toLocaleString()}${c.source === 'schedule' ? ` · scheduled task "${c.scheduleName ?? ''}"` : ''}*`, ''];
  for (const m of c.messages) {
    if (m.role === 'user') {
      out.push(`## You${m.shortcut ? ` (/${m.shortcut})` : ''}`, '', m.content, '');
      if (m.context?.url) out.push(`> Page: [${m.context.title || m.context.url}](${m.context.url})`, '');
      continue;
    }
    out.push(`## WebHand${m.model ? ` (${m.model})` : ''}`, '');
    for (const p of m.parts ?? []) {
      if (p.kind === 'text' && p.text.trim()) out.push(p.text.trim(), '');
      if (p.kind === 'tool') {
        const t = p.tool;
        if (t.final) out.push(`**Result:** ${t.final.summary}`, ...(t.final.result ? ['', t.final.result] : []), '');
        else out.push(`- \`${t.name}\` ${t.status}${t.summary ? `: ${t.summary}` : ''}${t.error ? `: ${t.error.message}` : ''}`);
      }
    }
    if (m.error) out.push(`> Error: ${m.error.message}`);
    out.push('');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

export function toJson(cs: Conversation[]): string {
  return JSON.stringify({ app: 'WebHand', exportedAt: new Date().toISOString(), conversations: cs }, null, 2);
}
