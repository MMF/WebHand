import { classifyClick } from '../agent/risk';
import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'click',
  description:
    'Click an element by its ref from the page outline, e.g. {"ref": 12}. Use x/y only when there is no ref. ' +
    'Opens links, folders, menus and buttons. The result tells you what changed.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer', description: 'Element ref, e.g. 12 for [12].' },
      x: { type: 'number', description: 'Viewport x (CSS px), only without ref.' },
      y: { type: 'number', description: 'Viewport y (CSS px), only without ref.' },
      button: { type: 'string', enum: ['left', 'right', 'middle'] },
      double: { type: 'boolean', description: 'Double-click.' },
    },
  },
  async requiresApproval({ ref }, ctx) {
    if (ref === undefined) return { reason: 'change', level: 'change', summary: 'Click at a screen position' };
    const info = await ctx.act.info(ref);
    const risk = classifyClick(info);
    const dialog = info.dialogName;
    if (risk.level === 'sensitive') return { reason: risk.category ?? 'change', level: 'sensitive', summary: risk.summary, targetRef: ref, dialog };
    if (risk.level === 'change') return { reason: 'change', level: 'change', summary: risk.summary, targetRef: ref, dialog };
    return null;
  },
  async execute({ ref, x, y, button, double }, ctx) {
    if (ref === undefined && (x === undefined || y === undefined)) {
      return { ok: false, error: { code: 'UNKNOWN', message: 'Give a ref (preferred) or both x and y.' } };
    }
    const target = ref !== undefined ? { ref } : { x: x ?? 0, y: y ?? 0 };
    const info = ref !== undefined ? await ctx.act.info(ref) : null;
    const o = await ctx.act.click(target, { button, double });
    const what = info ? `${info.role} "${info.name}"` : `(${x}, ${y})`;
    return actionResult(`${double ? 'Double-clicked' : 'Clicked'} ${what}.`, o);
  },
});
