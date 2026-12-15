import { defineTool, type AgentTab } from './types';

const who = (t: AgentTab) =>
  t.owner === 'original'
    ? "the user's own tab (original)"
    : t.owner === 'unknown'
      ? 'in the WebHand group, no record of who opened it'
      : t.thisTask
        ? 'opened by you in this task'
        : `opened by you in an earlier task: "${t.task ?? ''}"`;

export default defineTool({
  name: 'tabs_list',
  description:
    "List every tab in your tab group, as open in Chrome right now, with tab_id, title, URL and who opened it: the user's original tab, you in this task, or you in an earlier task.",
  schema: { type: 'object', properties: {} },
  requiresApproval: false,
  async execute(_args, ctx) {
    const tabs = await ctx.tabs.list();
    const opened = tabs.filter((t) => t.owner === 'opened').length;
    const lines = tabs.map((t) => `${t.current ? '→' : ' '} tab_id ${t.id}: "${t.title}" ${t.url} (${who(t)})`);
    const total = `${tabs.length} tab${tabs.length === 1 ? '' : 's'}`;
    return {
      ok: true,
      content: `Your tabs (→ = current): ${total}, ${opened} opened by you (limit ${ctx.settings.maxAgentTabs}).\n${lines.join('\n')}`,
      summary: `${total}, ${opened} opened by WebHand.`,
    };
  },
});
