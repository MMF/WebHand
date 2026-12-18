import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'find',
  description: 'Find elements by text or name, scrolling long lists to reach them; returns their refs.',
  schema: {
    type: 'object',
    properties: {
      query: { type: 'string' },
    },
    required: ['query'],
  },
  requiresApproval: false,
  async execute({ query }, ctx) {
    const { matches, scrolled } = await ctx.act.find(query);
    if (!matches.length) {
      return { ok: true, content: `No element matching "${query}" was found${scrolled ? '' : ', even after scrolling the page and its lists'}. It may be inside a collapsed folder or section (expand the likely one by clicking it), or reachable through the page's own search (a search box or search icon).`, summary: `find "${query}": no match.`, changed: false };
    }
    return {
      ok: true,
      content: `${scrolled ? 'Scrolled to bring matches into view. ' : ''}Matches for "${query}", best first:\n${wrapUntrusted(matches.join('\n'))}`,
      summary: `find "${query}": ${matches.length} match(es).`,
      changed: scrolled,
    };
  },
});
