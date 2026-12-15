import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'screenshot',
  description:
    'Take a screenshot of the current tab to see its visual layout, images, colors or charts. ' +
    'Defaults to the visible area; full_page captures the whole page; ref captures one element; ' +
    'marks draws numbered boxes that match element refs.',
  schema: {
    type: 'object',
    properties: {
      full_page: { type: 'boolean', description: 'Capture the entire scrollable page.' },
      ref: { type: 'integer', description: 'Capture only this element (from read_page).' },
      marks: { type: 'boolean', description: 'Overlay element ref numbers on the image.' },
      question: { type: 'string', description: 'What to look for (used when a separate vision model describes the image).' },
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
