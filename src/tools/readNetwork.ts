import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'read_network',
  description: "List the page's network requests with method, status, type, size and time.",
  schema: {
    type: 'object',
    properties: {
      url_pattern: { type: 'string', description: 'Regex.' },
      status: { type: 'string', description: 'E.g. "404" or "5xx".' },
      failed_only: { type: 'boolean' },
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
    if (!hits.length) return { ok: true, content: `No matching requests (${s.network.size} recorded since WebHand attached).`, summary: 'No matching requests.' };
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
