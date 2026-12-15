import { defineTool } from './types';

export default defineTool({
  name: 'notes',
  description: 'Save short notes that stay visible after older steps are trimmed.',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['add', 'read'] },
      text: { type: 'string' },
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
