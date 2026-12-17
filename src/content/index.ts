import type { ContentRequest, ContentResponse, PageSnapshot, PageState, PageText, Rect } from '../shared/pageProtocol';
import {
  clickPoint,
  domQuiet,
  elementInfo,
  find,
  focusAndSelect,
  formInput,
  resolveRef,
  scrollFallback,
  scrollables,
  setFiles,
  hitTest,
  toViewport,
  nearbyEditables,
  syntheticClick,
  syntheticKey,
  syntheticType,
  valueOf,
  waitFor,
  wheelPoint,
} from './actions';
import { selectText } from './selection';
import { setRecording } from './recorder';
import { extractTable } from './table';
import { clearOverlay, clickRipple, hideCursor, highlight, moveCursor, setGlow, showMarks, busy } from './overlay';
import { fingerprintOf, RefRegistry } from './refs';
import { snapshotTree, type Geometry } from './snapshot';
import { extractText } from './text';
import { accessibleName, getRole } from './roles';

type LPWindow = typeof globalThis & { __webhandContent?: true };
const g = globalThis as LPWindow;

// The script may be injected twice (manifest + on-demand for tabs opened before install).
if (!g.__webhandContent) {
  g.__webhandContent = true;

  const refs = new RefRegistry();
  // Not crypto.randomUUID: it doesn't exist on plain http:// pages.
  const pageId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('');

  const geometry = (): Geometry => ({
    rect: (el) => el.getBoundingClientRect(),
    viewport: { width: innerWidth, height: innerHeight },
    cursorPointer: (el) => getComputedStyle(el).cursor === 'pointer',
    shadowRoot: (el) => chrome.dom?.openOrClosedShadowRoot?.(el as HTMLElement) ?? null,
  });

  const element = (ref: number) => resolveRef(ref, refs, geometry());

  const focused = (): string => {
    let a: Element | null = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    if (!a || a === document.body) return '';
    const role = getRole(a) ?? a.tagName.toLowerCase();
    return `${role} "${accessibleName(a, role)}"`;
  };

  const handle = async (req: ContentRequest): Promise<unknown> => {
    switch (req.type) {
      case 'page/ping':
        return { pageId };
      case 'page/state': {
        const scroll = [Math.round(scrollY), ...scrollables().slice(0, 2).map((e) => Math.round(e.scrollTop))].join(',');
        const s: PageState = { url: location.href, title: document.title, focused: focused(), pageId, scroll };
        return s;
      }
      case 'page/snapshot': {
        if (req.options.refBase) refs.ensureBase(req.options.refBase);
        const tree = snapshotTree(document, req.options, refs, geometry());
        // Chrome shows text files (raw code, logs, JSON) as one <pre>, which the outline cuts short.
        const pre = document.body?.children.length === 1 && !/html|xml/.test(document.contentType) ? document.body.firstElementChild : null;
        const file = pre?.tagName === 'PRE' ? (pre.textContent?.length ?? 0) : 0;
        const snapshot: PageSnapshot = {
          url: location.href,
          title: document.title,
          pageId,
          text: file > tree.text.length ? `${tree.text}\n(plain text file, ${file} characters; only the start is shown: get_text reads it)` : tree.text,
          needs: tree.needs,
          elements: tree.elements,
          truncated: tree.truncated,
          ...(tree.full !== undefined ? { full: tree.full } : {}),
          maxRef: refs.maxRef(),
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
      case 'page/highlight': {
        const els = await Promise.all(req.refs.map(element));
        highlight(els, req.label, req.durationMs);
        return true;
      }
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
        const el = await element(req.ref);
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        const rect: Rect = { x: r.x, y: r.y, width: r.width, height: r.height };
        return { rect, dpr: devicePixelRatio, viewport: { width: innerWidth, height: innerHeight } };
      }
      case 'page/point':
        return { ...clickPoint(await element(req.ref)), info: elementInfo(await element(req.ref), req.ref) };
      case 'page/info':
        return elementInfo(await element(req.ref), req.ref);
      case 'page/setFiles':
        return setFiles(await element(req.ref), req.files);
      case 'page/scrollPos':
        return { x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
      case 'page/hitTest': {
        const h = hitTest(req.x, req.y, req.page);
        if (!h.el) return { x: h.x, y: h.y, desc: h.desc, ref: null, info: null };
        const role = getRole(h.el) ?? 'clickable';
        const name = accessibleName(h.el, role);
        const ref = refs.refFor(h.el, name ? fingerprintOf(role, name) : undefined);
        return { x: h.x, y: h.y, desc: h.desc, ref, info: elementInfo(h.el, ref) };
      }
      case 'page/toViewport':
        return toViewport(req.rect);
      case 'page/table':
        return extractTable(req.ref !== undefined ? await element(req.ref) : null);
      case 'page/record':
        setRecording(req.on);
        return true;
      case 'page/selectText':
        return selectText(await element(req.ref), req.text);
      case 'page/nearbyEditables':
        return nearbyEditables(await element(req.ref), (el, role, name) => refs.refFor(el, name ? fingerprintOf(role, name) : undefined));
      case 'page/cursor': {
        if (req.op === 'hide') {
          hideCursor();
          return true;
        }
        busy();
        if (req.visible === false) return true;
        let x = req.x ?? 0;
        let y = req.y ?? 0;
        if (req.ref !== undefined) {
          const p = clickPoint(await element(req.ref));
          x = p.x;
          y = p.y;
        }
        await moveCursor(x, y, req.durationMs ?? 300);
        if (req.op === 'click') clickRipple(x, y);
        if (req.op === 'type' && req.ref !== undefined) highlight([await element(req.ref)], 'Typing…', 1500);
        return true;
      }
      case 'page/glow':
        setGlow(req.on);
        return true;
      case 'page/focusedInfo': {
        let a: Element | null = document.activeElement;
        while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
        if (!a || a === document.body || a === document.documentElement) return null;
        return elementInfo(a, refs.peek(a) ?? 0);
      }
      case 'page/focus':
        return focusAndSelect(await element(req.ref), req.clear);
      case 'page/value':
        return valueOf(await element(req.ref));
      case 'page/formInput':
        return formInput(await element(req.ref), req.value);
      case 'page/syntheticClick': {
        const el = await element(req.ref);
        syntheticClick(el, clickPoint(el), req.double, req.button);
        return true;
      }
      case 'page/syntheticType':
        syntheticType(await element(req.ref), req.text);
        return true;
      case 'page/syntheticKey':
        syntheticKey(req.key);
        return true;
      case 'page/scrollIntoView': {
        const el = await element(req.ref);
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        return true;
      }
      case 'page/scrollFallback':
        return scrollFallback(req.dx, req.dy);
      case 'page/wheelPoint':
        return wheelPoint();
      case 'page/find':
        return find(req.query, refs, geometry(), req.scroll);
      case 'page/settle':
        return domQuiet(req.quietMs, req.timeoutMs);
      case 'page/waitFor':
        return waitFor(req);
    }
  };

  chrome.runtime.onMessage.addListener((msg: ContentRequest, _sender, sendResponse) => {
    if (typeof msg !== 'object' || msg === null || typeof msg.type !== 'string' || !msg.type.startsWith('page/')) return false;
    handle(msg).then(
      (value) => sendResponse({ ok: true, value } satisfies ContentResponse),
      (err: unknown) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies ContentResponse),
    );
    return true; // async response
  });
}
