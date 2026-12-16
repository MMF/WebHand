import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

/** RFC 4180-style CSV. */
export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');
}

/** Rows → objects keyed by the header row (deduplicated, blank names filled). */
export function toObjects(rows: string[][]): Record<string, string>[] {
  const [head = [], ...body] = rows;
  const seen = new Map<string, number>();
  const keys = head.map((h, i) => {
    const base = h || `column ${i + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base} (${n + 1})` : base;
  });
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
}

export default defineTool({
  name: 'extract_table',
  description: 'Get all rows of a table or grid: the one at ref, or the biggest on the page.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
      format: { type: 'string', enum: ['csv', 'json'], description: 'Default csv.' },
      max_rows: { type: 'integer', minimum: 1, maximum: 5000 },
    },
  },
  requiresApproval: false,
  async execute({ ref, format, max_rows }, ctx) {
    const t = await ctx.act.table(ref).catch((err: unknown) => {
      ctx.loadTools?.(['extract_data']); // the error suggests it
      throw err;
    });
    const limit = max_rows ?? 500;
    const rows = t.rows.slice(0, limit + (t.header ? 1 : 0));
    const cut = t.rows.length > rows.length;
    const body = format === 'json' ? JSON.stringify(t.header ? toObjects(rows) : rows, null, 1) : toCsv(rows);
    const n = t.rows.length - (t.header ? 1 : 0);
    const tab = await ctx.page.getTab();
    return {
      ok: true,
      content: `Table${t.name ? ` "${t.name}"` : ''}: ${n} rows${t.header ? ' + header' : ''}${cut ? ` (first ${limit} shown)` : ''}${t.others ? `; ${t.others} other table(s) on the page (pass a ref to pick one)` : ''}.\n${wrapUntrusted(body, { url: tab.url ?? '', title: tab.title ?? '' })}`,
      summary: `Extracted ${n} rows${t.name ? ` from "${t.name}"` : ''} as ${format === 'json' ? 'JSON' : 'CSV'}.`,
    };
  },
});
