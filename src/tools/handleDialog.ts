import { category } from '../agent/risk';
import { actionResult } from './actionResult';
import { defineTool, type ToolContext } from './types';

/** The dialog an approval was asked for: only that one may be answered with it. */
const approved = new WeakMap<ToolContext, number>();

export default defineTool({
  name: 'handle_dialog',
  description: 'Answer the JavaScript dialog that is blocking the page.',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['accept', 'dismiss'] },
      text: { type: 'string', description: 'Answer for a prompt dialog.' },
    },
    required: ['action'],
  },
  async requiresApproval({ action }, ctx) {
    const d = await ctx.act.currentDialog();
    if (d) approved.set(ctx, d.at);
    if (!d || d.userOnly || action === 'dismiss' || d.type === 'alert') return null;
    const cat = category(d.message);
    const summary = `Click OK on the page's ${d.type} dialog: "${d.message}"`;
    // `dialog`: an approved click that opened this confirm also covers answering it.
    if (cat) return { reason: cat, level: 'sensitive', summary, dialog: d.message };
    return { reason: 'change', level: 'change', summary, dialog: d.message };
  },
  async execute({ action, text }, ctx) {
    const o = await ctx.act.handleDialog(action === 'accept', text, approved.get(ctx));
    const line = o.observation.split('\n')[0] ?? '';
    if (o.info) return { ...actionResult(line, o), summary: line.split('. It was opened')[0] };
    if (!o.dispatched) return { ok: false, error: { code: 'UNKNOWN', message: o.observation } };
    return actionResult(line || 'Handled the dialog.', o);
  },
});
