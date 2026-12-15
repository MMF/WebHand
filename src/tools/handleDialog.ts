import { category } from '../agent/risk';
import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'handle_dialog',
  description:
    'Answer the JavaScript dialog (alert, confirm, prompt, "leave page?") that is blocking the page: action "accept" (OK) or "dismiss" (Cancel); text fills a prompt.',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['accept', 'dismiss'] },
      text: { type: 'string', description: 'Answer for a prompt dialog.' },
    },
    required: ['action'],
  },
  requiresApproval({ action }, ctx) {
    const d = ctx.act.dialog();
    if (!d || action === 'dismiss' || d.type === 'alert') return null;
    const cat = category(d.message);
    const summary = `Click OK on the page's ${d.type} dialog: "${d.message}"`;
    // `dialog`: an approved click that opened this confirm also covers answering it.
    if (cat) return { reason: cat, level: 'sensitive', summary, dialog: d.message };
    return { reason: 'change', level: 'change', summary, dialog: d.message };
  },
  async execute({ action, text }, ctx) {
    const o = await ctx.act.handleDialog(action === 'accept', text);
    if (!o.dispatched) return { ok: false, error: { code: 'UNKNOWN', message: o.observation } };
    return actionResult(o.observation.split('\n')[0] ?? 'Handled the dialog.', o);
  },
});
