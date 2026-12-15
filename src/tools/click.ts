import { creationKind } from '../agent/creationGuard';
import { classifyClick } from '../agent/risk';
import type { ElementInfo } from '../shared/pageProtocol';
import { actionResult } from './actionResult';
import { defineTool, type ToolContext } from './types';

/** The element a click will hit: by ref, or hit-tested at x/y. */
async function target(a: { ref?: number; x?: number; y?: number }, ctx: ToolContext): Promise<ElementInfo | null> {
  if (a.ref !== undefined) return ctx.act.info(a.ref);
  if (a.x === undefined || a.y === undefined) return null;
  return (await ctx.act.resolvePoint(a.x, a.y)).info;
}

export default defineTool({
  name: 'click',
  description:
    'Click an element by its ref from the page outline, e.g. {"ref": 12}. Always prefer refs. ' +
    'x/y (pixels in the latest screenshot) only for things with no ref; the result says what was at that point. ' +
    'Opens links, folders, menus and buttons. The result tells you what changed, including new tabs.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer', description: 'Element ref, e.g. 12 for [12].' },
      x: { type: 'number', description: 'Pixel x in the latest screenshot (only without ref).' },
      y: { type: 'number', description: 'Pixel y in the latest screenshot (only without ref).' },
      button: { type: 'string', enum: ['left', 'right', 'middle'] },
      double: { type: 'boolean', description: 'Double-click.' },
      reason: { type: 'string', description: 'Only when repeating a create/send action that was blocked: why a second one is needed.' },
    },
  },
  async requiresApproval(a, ctx) {
    const info = await target(a, ctx);
    if (!info) return { reason: 'change', level: 'change', summary: `Click at (${a.x}, ${a.y}) where there is no element` };
    const risk = classifyClick(info);
    const ref = a.ref ?? info.ref;
    const dialog = info.dialogName;
    if (risk.level === 'sensitive') return { reason: risk.category ?? 'change', level: 'sensitive', summary: risk.summary, targetRef: ref, dialog };
    if (risk.level === 'change') return { reason: 'change', level: 'change', summary: risk.summary, targetRef: ref, dialog };
    return null;
  },
  async creation(a, ctx) {
    const info = await target(a, ctx).catch(() => null);
    return creationKind('click', info);
  },
  async execute({ ref, x, y, button, double }, ctx) {
    if (ref === undefined && (x === undefined || y === undefined)) {
      return { ok: false, error: { code: 'UNKNOWN', message: 'Give a ref (preferred) or both x and y.' } };
    }
    const tgt = ref !== undefined ? { ref } : { x: x ?? 0, y: y ?? 0 };
    const info = ref !== undefined ? await ctx.act.info(ref) : null;
    const o = await ctx.act.click(tgt, { button, double });
    const what = info ? `${info.role} "${info.name}"` : `(${x}, ${y})`;
    return actionResult(`${double ? 'Double-clicked' : 'Clicked'} ${what}.`, o);
  },
});
