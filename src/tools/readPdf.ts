import { offscreen } from '../background/offscreen';
import type { NotPdf, PdfText } from '../shared/offscreen';
import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'read_pdf',
  description: 'Read the text of a PDF file, in the current tab or at url (other files: get_text).',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string' },
      pages: { type: 'string', description: 'E.g. "2" or "1-5".' },
    },
  },
  requiresApproval: false,
  async execute({ url, pages }, ctx) {
    const tab = await ctx.page.getTab();
    const target = url ?? tab.url ?? '';
    if (!/^(https?|file):/.test(target)) return { ok: false, error: { code: 'UNKNOWN', message: `No PDF to read at "${target}".` } };
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(pages?.trim() ?? '');
    const from = m ? Number(m[1]) : 1;
    const to = m ? Number(m[2] ?? m[1]) : Number.POSITIVE_INFINITY;
    const maxChars = Math.max(4000, ctx.settings.pageContextChars * 2);
    const pdf = await offscreen<PdfText | NotPdf>({ type: 'pdf', url: target, maxPages: Number.isFinite(to) ? to : 200, maxChars: maxChars + 20_000 });
    if ('notPdf' in pdf) {
      // The server's own words: keep them to what a content type can look like.
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(pdf.contentType) ? pdf.contentType : 'unknown type';
      const here = !url || url.split('#')[0] === tab.url?.split('#')[0];
      const hint = /^(image|audio|video|font)\//.test(type) ? (type.startsWith('image/') ? 'Open it and use screenshot.' : 'It has no text to read.') : here ? 'Use get_text.' : 'Open it with navigate, then use get_text.';
      return { ok: true, content: `This is not a PDF (${type}). ${hint}`, summary: `Not a PDF (${type}).`, changed: false };
    }
    let out = '';
    let shown = 0;
    for (let i = from - 1; i < Math.min(pdf.pages.length, to); i++) {
      const block = `--- Page ${i + 1} ---\n${pdf.pages[i]}\n`;
      if (out.length + block.length > maxChars) {
        out += block.slice(0, Math.max(0, maxChars - out.length));
        break;
      }
      out += block;
      shown = i + 1;
    }
    const cut = shown < Math.min(pdf.numPages, to);
    return {
      ok: true,
      content: `PDF "${pdf.title || target}" (${pdf.numPages} pages)${cut ? `: showing up to page ${shown || from}; ask for more with pages="${(shown || from) + 1}-…"` : ''}\n${wrapUntrusted(out || '(no text: it may be a scanned PDF; try screenshot or look)', { url: target, title: pdf.title })}`,
      summary: `Read ${shown ? `pages ${from}–${shown}` : 'the PDF'} of ${pdf.numPages}.`,
    };
  },
});
