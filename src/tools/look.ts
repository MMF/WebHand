import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'look',
  description:
    'Look at the page and answer a visual question ("which chart bar is highest?", "where is the red error?"). ' +
    'Uses your own vision, or the configured vision model when you cannot see images. ref limits it to one element.',
  schema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'What you want to know from the picture.' },
      ref: { type: 'integer', description: 'Only look at this element.' },
    },
    required: ['question'],
  },
  requiresApproval: false,
  async execute({ question, ref }, ctx) {
    if (!ctx.vision && !ctx.look) {
      return {
        ok: false,
        error: { code: 'UNKNOWN', message: 'No vision available: this model cannot see images and no vision model is set in settings. Use read_page, get_text or find instead.' },
      };
    }
    const shot = await ctx.page.screenshot(ref !== undefined ? { ref } : {});
    const tab = await ctx.page.getTab();
    const where = ref !== undefined ? `element [${ref}]` : 'the visible area';
    if (ctx.vision) {
      return {
        ok: true,
        content: `Image of ${where} (${shot.image.width}×${shot.image.height}) attached. Question: ${question}${shot.note ? ` ${shot.note}` : ''}`,
        summary: `Looked at ${where}.`,
        image: shot.image,
        thumb: shot.thumb,
      };
    }
    const answer = await (ctx.look as NonNullable<typeof ctx.look>)(shot.image, question);
    return {
      ok: true,
      content: `The vision model looked at ${where} (${shot.image.width}×${shot.image.height}):\n${wrapUntrusted(answer, { url: tab.url ?? '', title: tab.title ?? '' })}`,
      summary: `Looked at ${where}.`,
      thumb: shot.thumb,
    };
  },
});
