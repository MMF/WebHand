import { creationKind } from '../agent/creationGuard';
import { classifyType } from '../agent/risk';
import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'type',
  description:
    'Type text into a text field or editor by ref (only textboxes, search boxes, text areas and editors; not buttons or links). ' +
    'clear=true replaces the current content; submit=true presses Enter afterwards. ' +
    'Never use it for passwords: ask the user to type passwords themselves.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
      text: { type: 'string' },
      clear: { type: 'boolean', description: 'Replace the existing text (default false).' },
      submit: { type: 'boolean', description: 'Press Enter after typing.' },
      reason: { type: 'string', description: 'Only when repeating a blocked submit: why a second one is needed.' },
    },
    required: ['ref', 'text'],
  },
  async requiresApproval({ ref, text, submit }, ctx) {
    const info = await ctx.act.info(ref);
    if (info.isPassword || !info.typeable) return null; // refused in execute
    const risk = classifyType(info, text, submit ?? false);
    return { reason: risk.category ?? 'change', level: risk.level === 'sensitive' ? 'sensitive' : 'change', summary: risk.summary, targetRef: ref, dialog: info.dialogName };
  },
  async creation({ ref, submit }, ctx) {
    const info = await ctx.act.info(ref).catch(() => null);
    return creationKind('type', info, { submit });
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
    if (!info.typeable) {
      const near = await ctx.act.nearbyEditables(ref).catch(() => []);
      return {
        ok: false,
        error: {
          code: 'UNKNOWN',
          message: [
            `Nothing was typed: [${ref}] is ${info.role} "${info.name}", which is not a text field.`,
            near.length ? `Editable fields nearby:\n${near.map((l) => `  ${l}`).join('\n')}` : 'There is no editable field on the page right now.',
            'If clicking the element turns it into a text field (like a document title or a rename box), click it first, then type into the field that appears.',
          ].join('\n'),
        },
      };
    }
    const o = await ctx.act.type(ref, text, { clear, submit });
    return actionResult(`Typed into ${info.role} "${info.name}".`, o);
  },
});
