import { defineTool } from './types';

export default defineTool({
  name: 'done',
  description:
    'Finish a task where you acted on the page. summary: what you did and the outcome you verified. result: the answer or data the user asked for, if any, in the format they asked for and without a preamble (markdown). ' +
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
