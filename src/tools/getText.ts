import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'get_text',
  description: 'Get the main text of the page (article, post, document) without menus and footers.',
  schema: {
    type: 'object',
    properties: {
      max_chars: { type: 'integer', minimum: 500, maximum: 200000, description: 'Default 20000.' },
    },
  },
  requiresApproval: false,
  async execute({ max_chars }, ctx) {
    const page = await ctx.page.text(max_chars ?? 20_000);
    return {
      ok: true,
      content: `${wrapUntrusted(page.text || '(no main text found)', { url: page.url, title: page.title })}${page.truncated ? '\n(Text truncated.)' : ''}`,
      summary: `Read ${page.text.length} characters of text from ${page.title || page.url}.`,
    };
  },
});
