import { defineTool } from './types';

export default defineTool({
  name: 'tabs_close',
  description:
    "Close one tab you opened (or one your actions opened). Do this as soon as you are done reading it; save what you need with notes first. The user's own tab is never closed. To close all of them, use tabs_close_all_opened.",
  schema: { type: 'object', properties: { tab_id: { type: 'integer' } }, required: ['tab_id'] },
  async requiresApproval({ tab_id }, ctx) {
    const t = (await ctx.tabs.list()).find((x) => x.id === tab_id);
    if (t?.owner !== 'unknown') return null;
    return { reason: 'close-tabs', level: 'sensitive', summary: `Close "${t.title || t.url}". It is in the WebHand group, but WebHand has no record of opening it, so it may be yours.` };
  },
  async execute({ tab_id }, ctx) {
    await ctx.tabs.close(tab_id);
    const now = (await ctx.tabs.list()).find((t) => t.current);
    return {
      ok: true,
      content: `Closed tab ${tab_id}.${now ? ` You are now working in tab_id ${now.id}: "${now.title}".` : ''}`,
      summary: `Closed tab ${tab_id}.`,
      changed: true,
      closedTabs: 1,
    };
  },
});
