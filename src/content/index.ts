import type { ContentRequest, ContentResponse, PageSnapshot, PageText, Rect } from '../shared/pageProtocol';
import { clearOverlay, highlight, showMarks } from './overlay';
import { RefRegistry } from './refs';
import { snapshotTree, type Geometry } from './snapshot';
import { extractText } from './text';

type LPWindow = typeof globalThis & { __localpilotContent?: true };
const g = globalThis as LPWindow;

// The script may be injected twice (manifest + on-demand for tabs opened before install).
if (!g.__localpilotContent) {
  g.__localpilotContent = true;

  const refs = new RefRegistry();
  const pageId = crypto.randomUUID();

  const geometry = (): Geometry => ({
    rect: (el) => el.getBoundingClientRect(),
    viewport: { width: innerWidth, height: innerHeight },
    cursorPointer: (el) => getComputedStyle(el).cursor === 'pointer',
    shadowRoot: (el) => chrome.dom?.openOrClosedShadowRoot?.(el as HTMLElement) ?? null,
  });

  const element = (ref: number): Element => {
    const el = refs.get(ref);
    if (!el) throw new Error(`Element [${ref}] no longer exists on the page. Call read_page again for fresh refs.`);
    return el;
  };

  const handle = (req: ContentRequest): unknown => {
    switch (req.type) {
      case 'page/ping':
        return { pageId };
      case 'page/snapshot': {
        const tree = snapshotTree(document, req.options, refs, geometry());
        const snapshot: PageSnapshot = {
          url: location.href,
          title: document.title,
          pageId,
          text: tree.text,
          elements: tree.elements,
          truncated: tree.truncated,
          viewport: {
            width: innerWidth,
            height: innerHeight,
            scrollY: Math.round(scrollY),
            scrollHeight: document.documentElement.scrollHeight,
          },
        };
        return snapshot;
      }
      case 'page/text': {
        const { text, truncated } = extractText(document, req.maxChars);
        const out: PageText = { url: location.href, title: document.title, text, truncated };
        return out;
      }
      case 'page/highlight':
        highlight(req.refs.map(element), req.label, req.durationMs);
        return true;
      case 'page/clearHighlight':
        clearOverlay();
        return true;
      case 'page/marks':
        if (req.show) {
          // Fresh interactive pass so the numbers match what read_page would return now.
          snapshotTree(document, { filter: 'interactive', maxChars: 1_000_000 }, refs, geometry());
          showMarks(refs.lastPass());
        } else {
          clearOverlay();
        }
        return true;
      case 'page/rect': {
        const el = element(req.ref);
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        const rect: Rect = { x: r.x, y: r.y, width: r.width, height: r.height };
        return { rect, dpr: devicePixelRatio, viewport: { width: innerWidth, height: innerHeight } };
      }
    }
  };

  chrome.runtime.onMessage.addListener((msg: ContentRequest, _sender, sendResponse) => {
    if (typeof msg !== 'object' || msg === null || typeof msg.type !== 'string' || !msg.type.startsWith('page/')) return false;
    let res: ContentResponse;
    try {
      res = { ok: true, value: handle(msg) };
    } catch (err) {
      res = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    sendResponse(res);
    return false;
  });

  // A bfcache restore keeps the old document and refs: they stay valid. A real navigation
  // destroys this script and its registry, which invalidates every ref.
}
