import { defineTool } from './types';

export default defineTool({
  name: 'done',
  description:
    'Finish a task where you acted on the page. summary: what you did and the outcome you verified, for the user. result: optional data they asked for (markdown). ' +
    'Not for plain questions: answer those directly in your reply.',
  schema: {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      result: { type: 'string' },
    },
    required: ['summary'],
  },
  requiresApproval: false,
  async execute({ summary, result }) {
    return { ok: true, content: 'Task finished.', summary: `Done: ${summary}`, final: { summary, result } };
  },
});
