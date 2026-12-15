import { defineTool } from './types';

export default defineTool({
  name: 'wait',
  description: 'Wait for a time, a text or a CSS selector, at most 30 s.',
  schema: {
    type: 'object',
    properties: {
      ms: { type: 'integer', minimum: 0, maximum: 30000 },
      for_text: { type: 'string' },
      for_selector: { type: 'string' },
    },
  },
  requiresApproval: false,
  async execute({ ms, for_text, for_selector }, ctx) {
    const msg = await ctx.act.wait({ ms, text: for_text, selector: for_selector });
    return { ok: true, content: msg, summary: msg };
  },
});
