import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'screenshot',
  description: 'See the visible area, the full page or one element as an image.',
  schema: {
    type: 'object',
    properties: {
      full_page: { type: 'boolean' },
      ref: { type: 'integer' },
      marks: { type: 'boolean', description: 'Number the elements with their refs.' },
      question: { type: 'string', description: 'What to look for.' },
    },
  },
  requiresApproval: false,
  async execute({ full_page, ref, marks, question }, ctx) {
    const shot = await ctx.page.screenshot({ fullPage: full_page, ref, marks });
    const tab = await ctx.page.getTab();
    const where = `${shot.area} of ${tab.title || tab.url || 'the page'}`;
    let seen: string;
    if (ctx.vision) seen = `Screenshot of the ${where} (${shot.image.width}×${shot.image.height}) is attached.`;
    else if (ctx.look) {
      const described = await ctx.look(shot.image, question);
      seen = `The vision model looked at the ${where} (${shot.image.width}×${shot.image.height}) for you:\n${wrapUntrusted(described, { url: tab.url ?? '', title: tab.title ?? '' })}`;
    } else seen = `Screenshot of the ${where} was shown to the user. This model can't see images: use read_page or get_text to understand the page.`;
    return {
      ok: true,
      content: shot.note ? `${seen} ${shot.note}` : seen,
      summary: `Took a screenshot of the ${shot.area}.`,
      image: shot.image,
      thumb: shot.thumb,
    };
  },
});
