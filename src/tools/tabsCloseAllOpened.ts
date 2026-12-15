import { defineTool, type AgentTab } from './types';

const line = (t: AgentTab) => `  tab_id ${t.id}: "${t.title}" ${t.url}`;
const titles = (tabs: AgentTab[]) => `${tabs.slice(0, 8).map((t) => `"${t.title || t.url}"`).join(', ')}${tabs.length > 8 ? ` and ${tabs.length - 8} more` : ''}`;
const count = (n: number) => `${n} tab${n === 1 ? '' : 's'}`;

export default defineTool({
  name: 'tabs_close_all_opened',
  description:
    'Close every tab WebHand opened, in this task and earlier ones. Use it for "close the tabs you opened". ' +
    "The user's own tabs stay open. The result says exactly which tabs closed and which are still open.",
  schema: {
    type: 'object',
    properties: {
      keep_original: { type: 'boolean', description: "Keep the user's original tab (default true). false closes it too, and asks the user first." },
      include_unrecorded: { type: 'boolean', description: 'Also close tabs in the WebHand group that have no record of who opened them (default false). Asks the user first. Only use it when a result listed such tabs and the user wants them closed.' },
    },
  },
  async requiresApproval({ keep_original, include_unrecorded }, ctx) {
    const tabs = await ctx.tabs.list();
    const unknown = include_unrecorded ? tabs.filter((t) => t.owner === 'unknown') : [];
    const own = keep_original === false ? tabs.filter((t) => t.owner === 'original') : [];
    if (!unknown.length && !own.length) return null;
    const parts = [
      own.length ? `your own ${own.length === 1 ? 'tab' : 'tabs'}: ${titles(own)}` : '',
      unknown.length ? `${count(unknown.length)} in the WebHand group that WebHand has no record of opening (some may be yours): ${titles(unknown)}` : '',
    ].filter(Boolean);
    return { reason: 'close-tabs', level: 'sensitive', summary: `Close the tabs WebHand opened, and also ${parts.join('; and ')}` };
  },
  async execute({ keep_original, include_unrecorded }, ctx) {
    const { closed, failed, kept } = await ctx.tabs.closeAll({ keepOriginal: keep_original !== false, includeUnrecorded: include_unrecorded === true });
    const originals = kept.filter((t) => t.owner === 'original');
    const unknown = kept.filter((t) => t.owner === 'unknown');
    const busy = kept.filter((t) => t.owner === 'opened');
    const out = [closed.length ? `Closed ${count(closed.length)}:\n${closed.map(line).join('\n')}` : 'Closed 0 tabs: there were no tabs to close that WebHand has a record of opening.'];
    if (failed.length) out.push(`STILL OPEN, could not be closed (the page may be asking the user to confirm leaving):\n${failed.map(line).join('\n')}`);
    if (busy.length) out.push(`Left open, another running task is using them:\n${busy.map(line).join('\n')}`);
    if (originals.length) out.push(`Kept, the user's own:\n${originals.map(line).join('\n')}`);
    if (unknown.length) {
      out.push(
        `STILL OPEN in the WebHand group, with no record of who opened them:\n${unknown.map(line).join('\n')}\n` +
          'Tell the user about these. If they want them closed, call this again with include_unrecorded=true (WebHand asks them to confirm).',
      );
    }
    const left = failed.length + busy.length + unknown.length;
    return { ok: true, content: out.join('\n'), summary: `Closed ${count(closed.length)}${left ? `; ${left} still open` : ''}.`, changed: closed.length > 0, closedTabs: closed.length };
  },
});
