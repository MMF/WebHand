import { defineTool } from './types';

const MARK = { pending: '[ ]', in_progress: '[~]', done: '[x]' } as const;

export default defineTool({
  name: 'update_plan',
  description: 'Show the user a checklist for a task of 3 or more steps; send the whole list each time.',
  schema: {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        maxItems: 12,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'done'] },
          },
          required: ['title', 'status'],
        },
      },
    },
    required: ['steps'],
  },
  requiresApproval: false,
  async execute({ steps }) {
    const text = steps.map((s) => `${MARK[s.status]} ${s.title}`).join('\n');
    return { ok: true, content: `Plan updated:\n${text}`, summary: `Plan: ${steps.map((s) => `${MARK[s.status]} ${s.title}`).join('; ')}`, plan: steps };
  },
});
