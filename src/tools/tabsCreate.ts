import { getSiteMode } from '../shared/permissions';
import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'tabs_create',
  description:
    'Open a URL in a new tab in your tab group (e.g. to compare pages or keep the current one). switch=true (default) continues the work in the new tab.',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Absolute http(s) URL.' },
      switch: { type: 'boolean', description: 'Work in the new tab now (default true).' },
    },
    required: ['url'],
  },
  requiresApproval: false,
  async execute({ url, switch: sw }, ctx) {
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
      return { ok: false, error: { code: 'PAGE_RESTRICTED', message: `${parsed.hostname} is blocked in LocalPilot's site permissions. Tell the user.` } };
    }
    const tab = await ctx.tabs.open(parsed.href, sw !== false);
    if (sw === false) {
      return { ok: true, content: `Opened tab_id ${tab.id}: ${parsed.href} (in the background; call switch_tab to work in it).`, summary: `Opened ${parsed.hostname} in a new tab.`, changed: true };
    }
    const page = await ctx.tabs.switchTo(tab.id);
    await ctx.tabs.waitForLoad(tab.id);
    const snap = await page.snapshot({ filter: 'all', maxChars: ctx.settings.pageContextChars });
    return {
      ok: true,
      content: `Opened and switched to tab_id ${tab.id}: "${snap.title}" ${snap.url}\n\nPage now:\n${wrapUntrusted(snap.text || '(no readable elements)', { url: snap.url, title: snap.title })}`,
      summary: `Opened ${parsed.hostname} in a new tab (tab_id ${tab.id}).`,
      pageState: true,
      changed: true,
    };
  },
});
