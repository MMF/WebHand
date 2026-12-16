/**
 * Offscreen document: the jobs a service worker can't do (no DOM, no Workers):
 * writing the clipboard and parsing PDFs with pdf.js.
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { OffscreenRequest, OffscreenResponse, NotPdf, PdfText } from '../shared/offscreen';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse: (r: OffscreenResponse) => void) => {
  if (typeof msg !== 'object' || msg === null || (msg as { target?: unknown }).target !== 'offscreen') return false;
  handle(msg as OffscreenRequest).then(
    (value) => sendResponse({ ok: true, value }),
    (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
  );
  return true;
});

async function handle(req: OffscreenRequest): Promise<unknown> {
  switch (req.type) {
    case 'clipboard': {
      // execCommand works without focus here; navigator.clipboard needs a focused document.
      const ta = document.getElementById('clip') as HTMLTextAreaElement;
      ta.value = req.text;
      ta.select();
      if (!document.execCommand('copy')) throw new Error('Chrome refused the clipboard write.');
      return true;
    }
    case 'pdf':
      return pdfText(req.url, req.maxPages, req.maxChars);
  }
}

/** The body if it is a PDF. Looks at the start only, so a big file of another kind isn't downloaded. */
async function readPdf(res: Response): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  let checked = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (value) {
      chunks.push(value);
      size += value.length;
    }
    // Readers accept a header anywhere in the first 1024 bytes; servers get the type wrong, so it alone decides nothing.
    if (!checked && (done || size >= 1024)) {
      checked = true;
      const start = new TextDecoder('latin1').decode(join(chunks, size).subarray(0, 1029));
      if (!start.includes('%PDF-')) {
        void reader.cancel().catch(() => {});
        return null;
      }
    }
    if (done) return join(chunks, size);
  }
}

function join(chunks: Uint8Array[], size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function pdfText(url: string, maxPages: number, maxChars: number): Promise<PdfText | NotPdf> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Could not download the PDF (HTTP ${res.status}).`);
  const data = await readPdf(res);
  if (!data) return { notPdf: true, contentType: (res.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '' };
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  let chars = 0;
  let truncated = false;
  for (let n = 1; n <= doc.numPages; n++) {
    if (n > maxPages || chars >= maxChars) {
      truncated = true;
      break;
    }
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      if (!('str' in item)) continue;
      text += item.str + (item.hasEOL ? '\n' : '');
    }
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    pages.push(text);
    chars += text.length;
  }
  const meta = await doc.getMetadata().catch(() => null);
  const info = (meta?.info ?? {}) as { Title?: unknown };
  return { pages, numPages: doc.numPages, truncated, title: typeof info.Title === 'string' ? info.Title : '' };
}
