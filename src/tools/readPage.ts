import { SNAPSHOT_MAX_CHARS } from '../agent/contextBudget';
import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'read_page',
  description:
    'Get a fresh outline of the current page: one line per element, e.g. [12] button "Sign in". ' +
    'Numbers in brackets are element refs. On big pages, sections that are off screen are shortened to one line and long tables to their first rows: scroll there and read again, or use find or extract_table. Use it after the page changes, or with filter "interactive" to list only controls.',
  schema: {
    type: 'object',
    properties: {
      filter: {
        type: 'string',
        enum: ['interactive', 'all'],
        description: '"all" (default): text, headings and controls. "interactive": only things you can click or type into.',
      },
      max_chars: { type: 'integer', minimum: 500, maximum: 100000, description: 'Size limit for the outline. Default 12000, at most 18000.' },
    },
  },
  requiresApproval: false,
  async execute({ filter, max_chars }, ctx) {
    const snap = await ctx.page.snapshot({ filter: filter ?? 'all', maxChars: Math.min(max_chars ?? 12_000, SNAPSHOT_MAX_CHARS), compact: filter !== 'interactive' });
    const scroll = `Scrolled ${snap.viewport.scrollY}px of ${snap.viewport.scrollHeight}px (viewport ${snap.viewport.height}px).`;
    const more = snap.truncated ? '\n(Outline truncated: scroll down and read again, use find, or use filter "interactive".)' : '';
    return {
      ok: true,
      content: `${wrapUntrusted(snap.text || '(no readable elements)', { url: snap.url, title: snap.title })}\n${scroll}${more}`,
      summary: `Read ${snap.elements} elements of ${snap.title || snap.url}${snap.truncated ? ' (truncated)' : ''}.`,
    };
  },
});
