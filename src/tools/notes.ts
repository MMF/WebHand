import { defineTool } from './types';

export default defineTool({
  name: 'notes',
  description:
    'Your scratchpad for this task: action "add" saves a short note (facts you found, progress, values to reuse); "read" lists them. ' +
    'Notes stay visible to you even after older steps are trimmed from the context.',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['add', 'read'] },
      text: { type: 'string', description: 'The note (for add).' },
    },
    required: ['action'],
  },
  requiresApproval: false,
  async execute({ action, text }, ctx) {
    if (action === 'add') {
      if (!text?.trim()) return { ok: false, error: { code: 'UNKNOWN', message: 'Give the note in "text".' } };
      ctx.notes.add(text.trim().slice(0, 2000));
      return { ok: true, content: `Noted (${ctx.notes.read().length} notes).`, summary: `Note: ${text.trim().slice(0, 80)}` };
    }
    const all = ctx.notes.read();
    return { ok: true, content: all.length ? all.map((n, i) => `${i + 1}. ${n}`).join('\n') : '(no notes yet)', summary: `${all.length} notes.` };
  },
});
