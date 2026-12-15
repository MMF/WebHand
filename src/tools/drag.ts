import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'drag',
  description:
    'Drag one element onto another (or between viewport points): from_ref → to_ref, or from_x/from_y → to_x/to_y. ' +
    'For sliders, sortable lists, kanban cards and drop zones.',
  schema: {
    type: 'object',
    properties: {
      from_ref: { type: 'integer' },
      to_ref: { type: 'integer' },
      from_x: { type: 'number' },
      from_y: { type: 'number' },
      to_x: { type: 'number' },
      to_y: { type: 'number' },
    },
  },
  async requiresApproval({ from_ref, to_ref }, ctx) {
    const from = from_ref !== undefined ? await ctx.act.info(from_ref) : null;
    const to = to_ref !== undefined ? await ctx.act.info(to_ref) : null;
    const what = `Drag ${from ? `"${from.name}"` : 'from a screen position'} onto ${to ? `"${to.name}"` : 'a screen position'}`;
    // Dragging a list item onto something (a file onto a folder) moves it.
    if (from?.rowName || /folder|trash|bin/i.test(to?.name ?? '')) return { reason: 'move', level: 'sensitive', summary: what, targetRef: from_ref };
    return { reason: 'change', level: 'change', summary: what, targetRef: from_ref };
  },
  async execute(a, ctx) {
    const from = a.from_ref !== undefined ? { ref: a.from_ref } : a.from_x !== undefined && a.from_y !== undefined ? { x: a.from_x, y: a.from_y } : null;
    const to = a.to_ref !== undefined ? { ref: a.to_ref } : a.to_x !== undefined && a.to_y !== undefined ? { x: a.to_x, y: a.to_y } : null;
    if (!from || !to) return { ok: false, error: { code: 'UNKNOWN', message: 'Give from_ref (or from_x and from_y) and to_ref (or to_x and to_y).' } };
    return actionResult('Dragged.', await ctx.act.drag(from, to));
  },
});
