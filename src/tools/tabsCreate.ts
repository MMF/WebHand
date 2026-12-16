import { SNAPSHOT_MAX_CHARS } from '../agent/contextBudget';
import { getSiteMode } from '../shared/permissions';
import { wrapUntrusted } from '../shared/untrusted';
import { defineTool, type ToolContext, type ToolResult } from './types';

const samePage = (a: string, b: string) => {
  const plain = (u: string) => u.replace(/#.*$/, '').replace(/\/$/, '');
  return plain(a) === plain(b);
};
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

export default defineTool({
  name: 'tabs_create',
  description: 'Open a URL in a new tab, only to keep the current page open too; otherwise use navigate.',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string' },
      switch: { type: 'boolean', description: 'false: stay in this tab.' },
      over_limit: { type: 'boolean', description: 'Only after a result said the tab limit is reached.' },
    },
    required: ['url'],
  },
  async requiresApproval({ url, over_limit }, ctx) {
    const open = (await ctx.tabs.list()).filter((t) => t.owner === 'opened').length;
    const max = ctx.settings.maxAgentTabs;
    if (!over_limit || open < max) return null;
    return { reason: 'tab-limit', level: 'sensitive', allowTask: true, summary: `WebHand already has ${open} tabs open (your limit is ${max}). Open another one: ${url}` };
  },
  async execute({ url, switch: sw, over_limit }, ctx) {
    let target = url.trim();
    if (!/^[a-z][\w+.-]*:/i.test(target)) target = `https://${target}`;
    let parsed: URL;
    try {
      parsed = new URL(target);
    } catch {
      return { ok: false, error: { code: 'UNKNOWN', message: `"${url}" is not a valid URL.` } };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: { code: 'UNKNOWN', message: `Only http and https URLs can be opened (got ${parsed.protocol}).` } };
    }
    if ((await getSiteMode(target)) === 'blocked') {
      return { ok: false, error: { code: 'PAGE_RESTRICTED', message: `${parsed.hostname} is blocked in WebHand's site permissions. Tell the user.` } };
    }
    const all = await ctx.tabs.list();
    const here = all.find((t) => t.current);
    const same = all.find((t) => (t.thisTask || t.current) && samePage(t.url, parsed.href));
    if (same && sw === false) return { ok: true, content: `Already open: tab_id ${same.id} shows ${same.url}. No second tab was opened.`, summary: `${parsed.hostname} was already open (tab_id ${same.id}).`, changed: false };
    if (same) return show(ctx, same.id, `Already open: ${same.current ? 'you are in it' : 'switched to it'}, no second tab was opened. tab_id ${same.id}`, `${parsed.hostname} was already open (tab_id ${same.id}).`);
    // One site, one tab, unless the user or the model really wants several.
    if (here?.owner === 'opened' && here.thisTask && sw !== false && !ctx.wantsTabs && hostOf(here.url) === parsed.host && ctx.tabs.remindSameSite()) {
      return {
        ok: true,
        content: `Not opened: the tab you are in is already on ${parsed.host}. Use navigate with this URL to go there in the same tab ("back" returns). Only if you need both pages open at once, call tabs_create again.`,
        summary: `Not opened: already on ${parsed.host}, use navigate.`,
        changed: false,
      };
    }
    const open = all.filter((t) => t.owner === 'opened');
    if (open.length >= ctx.settings.maxAgentTabs && !over_limit) {
      return {
        ok: false,
        error: {
          code: 'UNKNOWN',
          message:
            `Not opened: you already have ${open.length} tabs open, and the limit is ${ctx.settings.maxAgentTabs}. Save what you need from them with notes, close the ones you are done with (tabs_close), then try again. ` +
            `If you really need them all open at once, call tabs_create with over_limit=true: WebHand asks the user.\nOpen now:\n${open.map((t) => `  tab_id ${t.id}: "${t.title}" ${t.url}${t.thisTask ? '' : ' (from an earlier task)'}`).join('\n')}`,
        },
      };
    }
    const tab = await ctx.tabs.open(parsed.href, sw !== false);
    if (sw === false) {
      return { ok: true, content: `Opened tab_id ${tab.id}: ${parsed.href} (in the background; call switch_tab to work in it).`, summary: `Opened ${parsed.hostname} in a new tab.`, changed: true };
    }
    return show(ctx, tab.id, `Opened and switched to tab_id ${tab.id}`, `Opened ${parsed.hostname} in a new tab (tab_id ${tab.id}).`, true);
  },
});

/** Work in this tab: switch there and report its page. */
async function show(ctx: ToolContext, id: number, what: string, summary: string, changed = false): Promise<ToolResult> {
  const page = await ctx.tabs.switchTo(id);
  await ctx.tabs.waitForLoad(id);
  const snap = await page.snapshot({ filter: 'all', maxChars: Math.min(ctx.settings.pageContextChars, SNAPSHOT_MAX_CHARS), compact: true });
  return {
    ok: true,
    content: `${what}: "${snap.title}" ${snap.url}\n\nPage now:\n${wrapUntrusted(snap.text || '(no readable elements)', { url: snap.url, title: snap.title })}`,
    summary,
    pageState: true,
    changed,
  };
}
