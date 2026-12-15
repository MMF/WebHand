import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'form_input',
  description:
    'Set a form control by ref: choose a select option (by its text), check or uncheck a checkbox/radio/switch ("true"/"false"), or set a date/number/range value.',
  schema: {
    type: 'object',
    properties: { ref: { type: 'integer' }, value: { type: 'string', description: 'Option text, "true"/"false", or the value.' } },
    required: ['ref', 'value'],
  },
  async requiresApproval({ ref, value }, ctx) {
    const info = await ctx.act.info(ref);
    return { reason: 'change', level: 'change', summary: `Set ${info.role} "${info.name}" to "${value}"`, targetRef: ref, dialog: info.dialogName };
  },
  async execute({ ref, value }, ctx) {
    const info = await ctx.act.info(ref);
    return actionResult(`Set ${info.role} "${info.name}" to "${value}".`, await ctx.act.formInput(ref, value));
  },
});
