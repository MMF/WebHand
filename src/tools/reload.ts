import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'reload',
  description: 'Reload the current page.',
  schema: { type: 'object', properties: {} },
  requiresApproval: false,
  async execute(_args, ctx) {
    return actionResult('Reloaded the page.', await ctx.act.reload());
  },
});
