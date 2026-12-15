import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'search_history',
  description: "Search the user's browsing history by words in the title or URL (e.g. to find a page they visited). Returns title, URL and last visit.",
  schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Words to look for; empty lists the most recent pages.' },
      days: { type: 'integer', minimum: 1, maximum: 365, description: 'How far back (default 30 days).' },
      max_results: { type: 'integer', minimum: 1, maximum: 50 },
    },
    required: ['query'],
  },
  requiresApproval: false,
  async execute({ query, days, max_results }) {
    if (!(await chrome.permissions.contains({ permissions: ['history'] }))) return { ok: false, error: { code: 'UNKNOWN', message: 'History search is turned off. The user can turn on "History and bookmarks" in WebHand settings.' } };
    const items = await chrome.history.search({ text: query, startTime: Date.now() - (days ?? 30) * 86_400_000, maxResults: max_results ?? 15 });
    if (!items.length) return { ok: true, content: `No history entries match "${query}".`, summary: 'No matches in history.' };
    const lines = items.map((h) => `- "${h.title || '(untitled)'}" ${h.url ?? ''} · last visit ${h.lastVisitTime ? new Date(h.lastVisitTime).toLocaleString() : '?'}`);
    return {
      ok: true,
      content: `History matching "${query}":\n${wrapUntrusted(lines.join('\n'), { url: 'chrome://history', title: 'Browsing history' })}`,
      summary: `${items.length} history entr${items.length === 1 ? 'y' : 'ies'}.`,
    };
  },
});
