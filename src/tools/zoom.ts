import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'zoom',
  description:
    'Full-resolution image of one region: an element by ref, or a box x/y/width/height in pixels of the latest screenshot. ' +
    'Use it to read small text, icons or charts. Prefer it over a full screenshot: it costs far fewer image tokens.',
  schema: {
    type: 'object',
    properties: {
      ref: { type: 'integer' },
      x: { type: 'number' },
      y: { type: 'number' },
      width: { type: 'number', minimum: 4 },
      height: { type: 'number', minimum: 4 },
      question: { type: 'string', description: 'What to look for (used when a separate vision model describes the image).' },
    },
  },
  requiresApproval: false,
  async execute({ ref, x, y, width, height, question }, ctx) {
    const region = x !== undefined && y !== undefined && width !== undefined && height !== undefined ? { x, y, width, height } : undefined;
    if (ref === undefined && !region) return { ok: false, error: { code: 'UNKNOWN', message: 'Give a ref, or x, y, width and height.' } };
    const shot = await ctx.page.screenshot({ ref: region ? undefined : ref, region, fullRes: true });
    const where = region ? `region ${Math.round(region.x)},${Math.round(region.y)} ${Math.round(region.width)}×${Math.round(region.height)}` : `element [${ref}]`;
    const size = `${shot.image.width}×${shot.image.height}`;
    let content: string;
    if (ctx.vision) content = `Zoomed image of ${where} (${size}) attached.${shot.note ? ` ${shot.note}` : ''}`;
    else if (ctx.look) {
      const tab = await ctx.page.getTab();
      const seen = await ctx.look(shot.image, question);
      content = `The vision model looked at ${where} (${size}) for you:\n${wrapUntrusted(seen, { url: tab.url ?? '', title: tab.title ?? '' })}${shot.note ? `\n${shot.note}` : ''}`;
    } else content = `Captured ${where}, but this model cannot see images. Use get_text or read_page instead.`;
    return {
      ok: true,
      content,
      summary: `Zoom: ${where} (${size}).`,
      image: shot.image,
      thumb: shot.thumb,
    };
  },
});
