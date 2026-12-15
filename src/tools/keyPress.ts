import { classifyKey } from '../agent/risk';
import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'key_press',
  description: 'Press a key or shortcut on the focused element, e.g. "Enter", "Escape", "Tab", "ArrowDown", "Control+a".',
  schema: {
    type: 'object',
    properties: { keys: { type: 'string', description: 'Key or combo joined by +, e.g. "Shift+Tab".' } },
    required: ['keys'],
  },
  async requiresApproval({ keys }, ctx) {
    const risk = classifyKey(keys, await ctx.act.focusedInfo().catch(() => null));
    if (risk.level === 'sensitive') return { reason: risk.category ?? 'change', level: 'sensitive', summary: risk.summary };
    if (risk.level === 'change') return { reason: 'change', level: 'change', summary: risk.summary };
    return null;
  },
  async execute({ keys }, ctx) {
    return actionResult(`Pressed ${keys}.`, await ctx.act.key(keys));
  },
});
