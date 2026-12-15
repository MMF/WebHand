import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'scroll',
  description: 'Scroll the page or its main list, or bring an element into view by ref.',
  schema: {
    type: 'object',
    properties: {
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
      ref: { type: 'integer' },
      amount: { type: 'integer', minimum: 50, maximum: 20000, description: 'Pixels; default most of a screen.' },
    },
  },
  requiresApproval: false,
  async execute({ direction, ref, amount }, ctx) {
    const what = ref !== undefined ? `to [${ref}]` : (direction ?? 'down');
    return actionResult(`Scrolled ${what}.`, await ctx.act.scroll({ direction, ref, amount }));
  },
});
