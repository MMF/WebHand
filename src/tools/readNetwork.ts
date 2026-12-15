import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'read_network',
  description:
    'List the network requests the page made since LocalPilot attached: method, status, type, size, time. Filter by URL pattern (regex), status (e.g. 404 or "4xx") or failed only.',
  schema: {
    type: 'object',
    properties: {
      url_pattern: { type: 'string' },
      status: { type: 'string', description: 'Exact code ("500") or class ("4xx", "5xx").' },
      failed_only: { type: 'boolean', description: 'Only requests with an HTTP error or network failure.' },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    },
  },
  requiresApproval: false,
  async execute({ url_pattern, status, failed_only, limit }, ctx) {
    const s = await ctx.act.devtools();
    let re: RegExp | null = null;
    try {
      re = url_pattern ? new RegExp(url_pattern, 'i') : null;
    } catch {
      return { ok: false, error: { code: 'UNKNOWN', message: `"${url_pattern}" is not a valid regex.` } };
    }
    const st = status?.trim().toLowerCase();
    const okStatus = (n?: number) => {
      if (!st) return true;
      if (n === undefined) return false;
      return /^\dxx$/.test(st) ? String(n)[0] === st[0] : String(n) === st;
    };
    const hits = [...s.network.values()]
      .filter((e) => (!re || re.test(e.url)) && okStatus(e.status) && (!failed_only || e.failed || (e.status ?? 0) >= 400))
      .slice(-(limit ?? 50));
    if (!hits.length) return { ok: true, content: `No matching requests (${s.network.size} recorded since LocalPilot attached).`, summary: 'No matching requests.' };
    const kb = (n?: number) => (n === undefined ? '' : n > 1024 ? ` ${(n / 1024).toFixed(1)} KB` : ` ${n} B`);
    const lines = hits.map((e) => `${e.method} ${e.failed ? `FAILED (${e.failed})` : (e.status ?? 'pending')} ${e.type}${kb(e.size)}${e.ms !== undefined ? ` ${e.ms} ms` : ''}  ${e.url.slice(0, 300)}`);
    const tab = await ctx.page.getTab();
    return {
      ok: true,
      content: `${hits.length} request(s), oldest first:\n${wrapUntrusted(lines.join('\n'), { url: tab.url ?? '', title: 'network log' })}`,
      summary: `${hits.length} request(s), ${hits.filter((e) => e.failed || (e.status ?? 0) >= 400).length} failed.`,
    };
  },
});
