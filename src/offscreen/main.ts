/**
 * Offscreen document: the jobs a service worker can't do (no DOM, no Workers):
 * writing the clipboard and parsing PDFs with pdf.js.
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { OffscreenRequest, OffscreenResponse, PdfText } from '../shared/offscreen';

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

async function pdfText(url: string, maxPages: number, maxChars: number): Promise<PdfText> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Could not download the PDF (HTTP ${res.status}).`);
  const data = new Uint8Array(await res.arrayBuffer());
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
