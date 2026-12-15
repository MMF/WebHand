import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'hover',
  description: 'Move the mouse over an element, to open hover menus and tooltips.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
    },
    required: ['ref'],
  },
  requiresApproval: false,
  async execute({ ref }, ctx) {
    return actionResult(`Hovered [${ref}].`, await ctx.act.hover(ref));
  },
});
