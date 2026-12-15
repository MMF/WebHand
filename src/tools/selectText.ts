import { defineTool } from './types';

export default defineTool({
  name: 'select_text',
  description: 'Select (highlight) the text of an element by ref, or only the given text inside it, e.g. before copying or to show the user a passage.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
      text: { type: 'string', description: 'Only select this text inside the element.' },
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
