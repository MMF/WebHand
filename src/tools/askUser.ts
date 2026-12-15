import { defineTool } from './types';

export default defineTool({
  name: 'ask_user',
  description:
    'Ask the user a question and wait for the answer, with optional answer buttons. Use it for sign-ins, CAPTCHAs, 2FA codes, ' +
    'missing details, and when several choices fit. Never guess when the user should decide.',
  schema: {
    type: 'object',
    properties: {
      question: { type: 'string' },
      options: { type: 'array', items: { type: 'string' }, maxItems: 6, description: 'Short answer choices shown as buttons.' },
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
