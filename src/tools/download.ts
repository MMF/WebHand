import { base64FromBytes } from '../background/images';
import { defineTool } from './types';

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').slice(0, 120) || 'download';

export default defineTool({
  name: 'download',
  description:
    'Download a file to the Downloads folder: from a URL, or text content you made (e.g. CSV from extract_table). Always asks the user first.',
  schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'http(s) URL of the file.' },
      content: { type: 'string', description: 'Text to save instead of a URL.' },
      filename: { type: 'string', description: 'File name, e.g. "report.csv".' },
    },
    required: ['filename'],
  },
  requiresApproval({ url, content, filename }) {
    const what = url ? `from ${url}` : `${content?.length ?? 0} characters of text`;
    return { reason: 'download', level: 'sensitive', summary: `Download "${safeName(filename)}" (${what}) to your Downloads folder` };
  },
  async execute({ url, content, filename }) {
    if (!url && content === undefined) return { ok: false, error: { code: 'UNKNOWN', message: 'Give a url or content.' } };
    if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: { code: 'UNKNOWN', message: 'Only http(s) URLs can be downloaded.' } };
    const name = safeName(filename);
    const mime = /\.csv$/i.test(name) ? 'text/csv' : /\.json$/i.test(name) ? 'application/json' : /\.html?$/i.test(name) ? 'text/html' : 'text/plain';
    const src = url ?? `data:${mime};charset=utf-8;base64,${base64FromBytes(new TextEncoder().encode(content ?? ''))}`;
    const id = await chrome.downloads.download({ url: src, filename: name, conflictAction: 'uniquify', saveAs: false });
    // Wait (briefly) for it to finish, to report the real result.
    for (let i = 0; i < 100; i++) {
      const [d] = await chrome.downloads.search({ id });
      if (d?.state === 'complete') return { ok: true, content: `Downloaded to ${d.filename} (${d.fileSize} bytes).`, summary: `Downloaded ${name}.` };
      if (d?.state === 'interrupted') return { ok: false, error: { code: 'UNKNOWN', message: `The download failed: ${d.error ?? 'interrupted'}.` } };
      await new Promise((r) => setTimeout(r, 150));
    }
    return { ok: true, content: `Download of ${name} started (still in progress).`, summary: `Downloading ${name}.` };
  },
});
