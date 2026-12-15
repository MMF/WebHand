import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'read_console',
  description:
    "Read the page's console messages and uncaught errors (since LocalPilot attached to the tab), newest last. Filter by level and a text pattern (regex).",
  schema: {
    type: 'object',
    properties: {
      level: { type: 'string', enum: ['error', 'warning', 'info', 'log', 'all'], description: 'Minimum level (default all).' },
      pattern: { type: 'string', description: 'Only messages matching this regex (case-insensitive).' },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    },
  },
  requiresApproval: false,
  async execute({ level, pattern, limit }, ctx) {
    const s = await ctx.act.devtools();
    const rank = { debug: 0, log: 1, info: 1, warning: 2, error: 3 } as const;
    const min = level === 'error' ? 3 : level === 'warning' ? 2 : level === 'info' || level === 'log' ? 1 : 0;
    let re: RegExp | null = null;
    try {
      re = pattern ? new RegExp(pattern, 'i') : null;
    } catch {
      return { ok: false, error: { code: 'UNKNOWN', message: `"${pattern}" is not a valid regex.` } };
    }
    const hits = s.console.filter((e) => rank[e.level] >= min && (!re || re.test(e.text))).slice(-(limit ?? 50));
    if (!hits.length) {
      return { ok: true, content: `No console messages${level && level !== 'all' ? ` at level ${level} or above` : ''}${pattern ? ` matching /${pattern}/` : ''} (${s.console.length} in total since LocalPilot attached).`, summary: 'No matching console messages.' };
    }
    const lines = hits.map((e) => `[${e.level}] ${e.source !== 'console' ? `(${e.source}) ` : ''}${e.text}${e.url ? `  — ${e.url.split('/').pop()}${e.line ? `:${e.line}` : ''}` : ''}`);
    const tab = await ctx.page.getTab();
    return {
      ok: true,
      content: `${hits.length} console message(s):\n${wrapUntrusted(lines.join('\n'), { url: tab.url ?? '', title: 'console' })}`,
      summary: `${hits.length} console message(s), ${hits.filter((e) => e.level === 'error').length} error(s).`,
    };
  },
});
