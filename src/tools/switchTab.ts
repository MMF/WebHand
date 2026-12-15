import { SNAPSHOT_MAX_CHARS } from '../agent/contextBudget';
import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'switch_tab',
  description:
    "Work in another of your tabs: the one you started in, or a tab one of your actions opened (the result said NEW TAB with its tab_id). Returns that tab's page outline.",
  schema: { type: 'object', properties: { tab_id: { type: 'integer' } }, required: ['tab_id'] },
  requiresApproval: false,
  async execute({ tab_id }, ctx) {
    const page = await ctx.tabs.switchTo(tab_id);
    const snap = await page.snapshot({ filter: 'all', maxChars: Math.min(ctx.settings.pageContextChars, SNAPSHOT_MAX_CHARS), compact: true });
    return {
      ok: true,
      content: `Now working in tab ${tab_id}: "${snap.title}" ${snap.url}\n\nPage now (${snap.elements} elements${snap.truncated ? ', truncated' : ''}):\n${wrapUntrusted(snap.text || '(no readable elements)', { url: snap.url, title: snap.title })}`,
      summary: `Switched to tab ${tab_id} ("${snap.title}").`,
      pageState: true,
      changed: true,
    };
  },
});
