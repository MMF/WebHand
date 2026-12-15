import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'find',
  description:
    'Find elements by their text or name, e.g. "Security" or "Save button". Scrolls long and virtualized lists to bring matches into the page. ' +
    'Returns matching outline lines with refs, best first.',
  schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  requiresApproval: false,
  async execute({ query }, ctx) {
    const { matches, scrolled } = await ctx.act.find(query);
    if (!matches.length) {
      return { ok: true, content: `No element matching "${query}" was found${scrolled ? '' : ', even after scrolling the page and its lists'}.`, summary: `find "${query}": no match.`, changed: false };
    }
    return {
      ok: true,
      content: `${scrolled ? 'Scrolled to bring matches into view. ' : ''}Matches for "${query}", best first:\n${wrapUntrusted(matches.join('\n'))}`,
      summary: `find "${query}": ${matches.length} match(es).`,
      changed: scrolled,
    };
  },
});
