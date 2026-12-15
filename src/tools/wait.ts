import { defineTool } from './types';

export default defineTool({
  name: 'wait',
  description: 'Wait: for ms milliseconds, or until for_text appears on the page, or until for_selector matches (max 30 s).',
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
