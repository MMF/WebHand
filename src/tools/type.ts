import { classifyType } from '../agent/risk';
import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'type',
  description:
    'Type text into a text field or editor by ref. clear=true replaces the current content; submit=true presses Enter afterwards. ' +
    'Never use it for passwords: ask the user to type passwords themselves.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
      text: { type: 'string' },
      clear: { type: 'boolean', description: 'Replace the existing text (default false).' },
      submit: { type: 'boolean', description: 'Press Enter after typing.' },
    },
    required: ['ref', 'text'],
  },
  async requiresApproval({ ref, text, submit }, ctx) {
    const info = await ctx.act.info(ref);
    if (info.isPassword) return null; // refused in execute: the user types passwords
    const risk = classifyType(info, text, submit ?? false);
    return { reason: risk.category ?? 'change', level: risk.level === 'sensitive' ? 'sensitive' : 'change', summary: risk.summary, targetRef: ref, dialog: info.dialogName };
  },
  async execute({ ref, text, clear, submit }, ctx) {
    const info = await ctx.act.info(ref);
    if (info.isPassword) {
      await ctx.page.highlight([ref], 'Type your password here').catch(() => {});
      return {
        ok: false,
        error: {
          code: 'UNKNOWN',
          message: `[${ref}] is a password field. LocalPilot never types passwords. Ask the user to type it themselves (it is highlighted on the page), wait for them to confirm, then continue.`,
        },
      };
    }
    const o = await ctx.act.type(ref, text, { clear, submit });
    return actionResult(`Typed into ${info.role} "${info.name}".`, o);
  },
});
