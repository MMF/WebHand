import { defineTool } from './types';

export default defineTool({
  name: 'select_text',
  description: "Select an element's text, or only the given text inside it.",
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
      text: { type: 'string' },
    },
    required: ['ref'],
  },
  requiresApproval: false,
  async execute({ ref, text }, ctx) {
    const selected = await ctx.act.selectText(ref, text);
    const shown = selected.length > 200 ? `${selected.slice(0, 200)}…` : selected;
    return { ok: true, content: `Selected ${selected.length} characters: "${shown}"`, summary: `Selected "${shown.slice(0, 60)}"`, changed: true };
  },
});
