import { defineTool } from './types';

export default defineTool({
  name: 'tabs_close',
  description: "Close a tab you opened (or one your actions opened) when you no longer need it. The user's own starting tab is never closed.",
  schema: { type: 'object', properties: { tab_id: { type: 'integer' } }, required: ['tab_id'] },
  requiresApproval: false,
  async execute({ tab_id }, ctx) {
    await ctx.tabs.close(tab_id);
    const now = (await ctx.tabs.list()).find((t) => t.current);
    return {
      ok: true,
      content: `Closed tab ${tab_id}.${now ? ` You are now working in tab_id ${now.id}: "${now.title}".` : ''}`,
      summary: `Closed tab ${tab_id}.`,
      changed: true,
    };
  },
});
