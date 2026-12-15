import { defineTool } from './types';

export default defineTool({
  name: 'tabs_list',
  description: 'List your tabs (the tab you started in plus tabs you or your actions opened), with tab_id, title and URL.',
  schema: { type: 'object', properties: {} },
  requiresApproval: false,
  async execute(_args, ctx) {
    const tabs = await ctx.tabs.list();
    const lines = tabs.map((t) => `${t.current ? '→' : ' '} tab_id ${t.id}: "${t.title}" ${t.url}`);
    return { ok: true, content: `Your tabs (→ = current):\n${lines.join('\n')}`, summary: `${tabs.length} tab${tabs.length === 1 ? '' : 's'}.` };
  },
});
