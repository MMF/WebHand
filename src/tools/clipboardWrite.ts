import { offscreen } from '../background/offscreen';
import { defineTool } from './types';

export default defineTool({
  name: 'clipboard_write',
  description: "Copy text to the user's clipboard (replaces what is there), e.g. an answer or extracted data they asked to copy.",
  schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  requiresApproval({ text }) {
    const preview = text.length > 80 ? `${text.slice(0, 80)}…` : text;
    return { reason: 'change', level: 'change', summary: `Copy to your clipboard: "${preview}" (${text.length} characters)` };
  },
  async execute({ text }) {
    await offscreen({ type: 'clipboard', text });
    return { ok: true, content: `Copied ${text.length} characters to the clipboard.`, summary: `Copied ${text.length} characters to the clipboard.` };
  },
});
