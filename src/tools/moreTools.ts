import { defineTool } from './types';

/**
 * Loads rarely used tools by name. The loop offers it with the names that are still
 * missing filled in (see agent/toolset.ts), so a tool the page or request gave no hint of
 * is one call away.
 */
export default defineTool({
  name: 'more_tools',
  description: 'Load more tools for your next steps.',
  schema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' } } }, required: ['names'] },
  requiresApproval: false,
  async execute({ names }, ctx) {
    const loaded = ctx.loadTools?.(names) ?? [];
    const unknown = names.filter((n) => !loaded.includes(n));
    if (!loaded.length) return { ok: false, error: { code: 'UNKNOWN', message: `No such tool: ${unknown.join(', ') || '(none named)'}.` } };
    return { ok: true, content: `Loaded: ${loaded.join(', ')}. Call them now.${unknown.length ? ` Not available: ${unknown.join(', ')}.` : ''}`, summary: `Loaded ${loaded.join(', ')}.` };
  },
});
