import { defineTool } from './types';

export default defineTool({
  name: 'ask_user',
  description: 'Ask the user a question and wait for the answer: sign-ins, CAPTCHAs, codes, missing details, or a choice that is theirs.',
  schema: {
    type: 'object',
    properties: {
      question: { type: 'string' },
      options: { type: 'array', items: { type: 'string' }, maxItems: 6, description: 'Answer buttons.' },
    },
    required: ['question'],
  },
  requiresApproval: false,
  async execute({ question, options }, ctx) {
    const answer = await ctx.askUser(question, options);
    if (answer === null) return { ok: false, error: { code: 'ABORTED', message: 'Stopped.' } };
    return { ok: true, content: `The user answered: ${answer}`, summary: `Asked "${question}"; answer: ${answer}` };
  },
});
