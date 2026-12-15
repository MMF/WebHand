import { SNAPSHOT_MAX_CHARS } from '../agent/contextBudget';
import { getSiteMode } from '../shared/permissions';
import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'tabs_create',
  description:
    'Open a URL in a new tab in your tab group (e.g. to compare pages or keep the current one). switch=true (default) continues the work in the new tab. ' +
    'The number of open tabs is limited: save what you need with notes and tabs_close each tab when you are done with it.',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Absolute http(s) URL.' },
      switch: { type: 'boolean', description: 'Work in the new tab now (default true).' },
      over_limit: { type: 'boolean', description: 'Only after a result said the tab limit is reached, and only if you need them all open at once: asks the user to allow one more.' },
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
    const open = (await ctx.tabs.list()).filter((t) => t.owner === 'opened');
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
    const page = await ctx.tabs.switchTo(tab.id);
    await ctx.tabs.waitForLoad(tab.id);
    const snap = await page.snapshot({ filter: 'all', maxChars: Math.min(ctx.settings.pageContextChars, SNAPSHOT_MAX_CHARS), compact: true });
    return {
      ok: true,
      content: `Opened and switched to tab_id ${tab.id}: "${snap.title}" ${snap.url}\n\nPage now:\n${wrapUntrusted(snap.text || '(no readable elements)', { url: snap.url, title: snap.title })}`,
      summary: `Opened ${parsed.hostname} in a new tab (tab_id ${tab.id}).`,
      pageState: true,
      changed: true,
    };
  },
});
