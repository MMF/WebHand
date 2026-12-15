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
  description: 'List your open tabs with tab_id, title, URL and who opened them.',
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
