import { claimList } from '../agent/claims';
import { defineTool } from './types';

export default defineTool({
  name: 'done',
  description: 'Finish a task in which you acted on the page; answer plain questions directly instead.',
  schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'What you did and the outcome you verified.' },
      result: { type: 'string', description: 'The answer or data asked for, in the format asked for, without a preamble.' },
      actions_claimed: claimList,
    },
    required: ['summary', 'actions_claimed'],
  },
  requiresApproval: false,
  async execute({ summary, result }) {
    return { ok: true, content: 'Task finished.', summary: `Done: ${summary}`, final: { summary, result } };
  },
});
