import { WebHandError } from '../shared/errors';
import { PAGE_NEEDS } from '../shared/pageProtocol';
import type { ContentRequest, ContentResponse, PageNeed, PageSnapshot, PageText, Rect, ScrollPos, SnapshotOptions } from '../shared/pageProtocol';
import type { PageDriver, ScreenshotOptions, ScreenshotResult } from '../tools/types';
import { describeDialog, type PageDialog } from '../shared/dialogs';
import { CdpSession, withDebugger } from './cdp';
import { clampToViewport, getShotMapping, imageBoxToPage, mappingFor, setShotMapping, toDeviceCrop, type Box } from './coords';
import { blobFromDataUrl, bytesFromBase64, encodeJpeg } from './images';

const RESTRICTED = [
  /^chrome:/,
  /^chrome-extension:/,
  /^chrome-untrusted:/,
  /^devtools:/,
  /^edge:/,
  /^about:/,
  /^view-source:/,
  /^https:\/\/chromewebstore\.google\.com/,
  /^https:\/\/chrome\.google\.com\/webstore/,
];

export function isRestrictedUrl(url: string | undefined): boolean {
  return !url || RESTRICTED.some((r) => r.test(url));
}

function restricted(url: string | undefined): WebHandError {
  const where = url ? new URL(url).protocol.replace(':', '') : 'this';
  return new WebHandError({
    code: 'PAGE_RESTRICTED',
    message: url?.startsWith('file:')
      ? 'WebHand can’t read local files unless you enable “Allow access to file URLs” for it on chrome://extensions.'
      : `Chrome doesn’t allow extensions to read ${where === 'https' ? 'the Chrome Web Store' : `${where}:// pages`}. Switch to a normal web page.`,
    detail: url,
  });
}

export async function activeTab(windowId: number): Promise<chrome.tabs.Tab & { id: number }> {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (!tab?.id) throw new WebHandError({ code: 'NO_TAB', message: 'No active tab in this window.' });
  return tab as chrome.tabs.Tab & { id: number };
}

/** Inject the content script into tabs that were open before the extension loaded. */
async function inject(tabId: number): Promise<void> {
  const files = chrome.runtime.getManifest().content_scripts?.flatMap((c) => c.js ?? []) ?? [];
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files });
}

/**
 * Highest ref each tab has used, across its documents. A new document numbers its refs
 * above it, so a ref from before a navigation can never match an element after it.
 * Kept in session storage to survive worker restarts.
 */
const refMax = new Map<number, number>();
async function refBaseFor(tabId: number): Promise<number> {
  if (!refMax.has(tabId)) {
    const key = `refmax/${tabId}`;
    refMax.set(tabId, ((await chrome.storage.session.get(key))[key] as number | undefined) ?? 0);
  }
  return (refMax.get(tabId) ?? 0) + 1;
}
function recordRefMax(tabId: number, max: number | undefined): void {
  if (!max || max <= (refMax.get(tabId) ?? 0)) return;
  refMax.set(tabId, max);
  void chrome.storage.session.set({ [`refmax/${tabId}`]: max }).catch(() => {});
}

/** What the newest outline of each tab calls for. */
const needs = new Map<number, PageNeed[]>();
export const pageNeeds = (tabId: number): readonly PageNeed[] => needs.get(tabId) ?? [];

/**
 * Ask the content script, but never hang: a JavaScript dialog freezes the page and the
 * content script with it, so every request races against dialogs and a timeout.
 */
export async function sendToTab<T>(tab: chrome.tabs.Tab & { id: number }, req: ContentRequest, timeoutMs = 20_000): Promise<T> {
  if (isRestrictedUrl(tab.url)) throw restricted(tab.url);
  const session = CdpSession.get(tab.id);
  const blocked = (d: PageDialog) => new WebHandError({ code: 'UNKNOWN', message: describeDialog(d) });
  const open = await session.current();
  if (open) throw blocked(open);
  const watch = session.nextDialog();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      ask<T>(tab, req),
      watch.promise.then((d): never => {
        throw blocked(d);
      }),
      new Promise<never>((_, rej) => {
        timer = setTimeout(
          () => rej(new WebHandError({ code: 'UNKNOWN', message: `The page did not respond within ${Math.round(timeoutMs / 1000)} s. It may be frozen by a dialog or busy; ask the user to check the tab.` })),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    watch.cancel();
    clearTimeout(timer);
  }
}

async function ask<T>(tab: chrome.tabs.Tab & { id: number }, req: ContentRequest): Promise<T> {
  if (req.type === 'page/snapshot') req = { ...req, options: { ...req.options, refBase: await refBaseFor(tab.id) } };
  let res: ContentResponse<T> | undefined;
  try {
    res = (await chrome.tabs.sendMessage(tab.id, req, { frameId: 0 })) as ContentResponse<T>;
  } catch (err) {
    if (!/Receiving end does not exist|Could not establish connection/i.test(String(err))) throw err;
    try {
      await inject(tab.id);
    } catch (e) {
      if (tab.url?.startsWith('file:') || /cannot be scripted|Cannot access/i.test(String(e))) throw restricted(tab.url);
      throw e;
    }
    res = (await chrome.tabs.sendMessage(tab.id, req, { frameId: 0 })) as ContentResponse<T>;
  }
  if (!res) throw new Error('No response from the page.');
  if (!res.ok) {
    throw new WebHandError({ code: /no longer exists/.test(res.error) ? 'STALE_REF' : 'UNKNOWN', message: res.error });
  }
  if (req.type === 'page/snapshot') {
    const snap = res.value as Pick<PageSnapshot, 'maxRef' | 'needs'>;
    recordRefMax(tab.id, snap.maxRef);
    needs.set(tab.id, PAGE_NEEDS.filter((n) => snap.needs?.includes(n)));
  }
  return res.value;
}

const THUMB_WIDTH = 360;

export function createPageDriver(tabId: number, opts: { maxWidth: number }): PageDriver {
  const tab = async () => (await chrome.tabs.get(tabId)) as chrome.tabs.Tab & { id: number };
  const send = async <T>(req: ContentRequest) => sendToTab<T>(await tab(), req);

  const visible = async (): Promise<Blob> => {
    const t = await tab();
    if (isRestrictedUrl(t.url)) throw restricted(t.url);
    if (!t.active) {
      // The agent's (pinned) tab is in the background: captureVisibleTab would capture
      // whatever the user is looking at. Ask CDP for this tab's own frame instead.
      const data = await Promise.race([
        withDebugger(tabId, (cdp) => cdp<{ data: string }>('Page.captureScreenshot', { format: 'png' })),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000)),
      ]).catch(() => null);
      if (!data) throw new WebHandError({ code: 'UNKNOWN', message: 'The agent’s tab is in the background and Chrome would not render a screenshot of it. Switch to that tab to take one.' });
      return new Blob([bytesFromBase64(data.data)], { type: 'image/png' });
    }
    const dataUrl = await chrome.tabs.captureVisibleTab(t.windowId, { format: 'png' });
    return blobFromDataUrl(dataUrl);
  };

  return {
    tabId,
    getTab: tab,
    snapshot: (options: SnapshotOptions) => send<PageSnapshot>({ type: 'page/snapshot', options }),
    text: (maxChars: number) => send<PageText>({ type: 'page/text', maxChars }),
    async highlight(refs, label, durationMs) {
      await send({ type: 'page/highlight', refs, label, durationMs });
    },
    async clearHighlight() {
      await send({ type: 'page/clearHighlight' });
    },
    async screenshot(o: ScreenshotOptions): Promise<ScreenshotResult> {
      const dialog = await CdpSession.get(tabId).current();
      if (dialog) throw new WebHandError({ code: 'UNKNOWN', message: describeDialog(dialog) });
      let note: string | undefined;
      const coordsNote = (img: { width: number; height: number }) =>
        `Coordinates: x/y you pass to click, drag or zoom are pixels in this ${img.width}×${img.height} image.`;
      if (o.fullPage) {
        try {
          let page: Box = { x: 0, y: 0, width: 0, height: 0 };
          const blob = await withDebugger(tabId, async (cdp) => {
            const m = await cdp<{ cssContentSize: { width: number; height: number } }>('Page.getLayoutMetrics');
            const width = Math.ceil(m.cssContentSize.width);
            const height = Math.min(Math.ceil(m.cssContentSize.height), 12_000);
            if (m.cssContentSize.height > height) note = `Page is very tall; captured the top ${height}px.`;
            page = { x: 0, y: 0, width, height };
            const shot = await cdp<{ data: string }>('Page.captureScreenshot', {
              format: 'png',
              captureBeyondViewport: true,
              clip: { x: 0, y: 0, width, height, scale: 1 },
            });
            return new Blob([bytesFromBase64(shot.data)], { type: 'image/png' });
          });
          const image = await encodeJpeg(blob, opts.maxWidth);
          setShotMapping(tabId, mappingFor(page, image.width, image.height));
          return { image, thumb: await encodeJpeg(blob, THUMB_WIDTH, 0.7), note: [note, coordsNote(image)].filter(Boolean).join(' '), area: 'full page' };
        } catch (err) {
          if (!(err instanceof WebHandError) || err.code !== 'DEBUGGER_REFUSED') throw err;
          note = `${err.message} Captured the visible area instead.`;
        }
      }

      // The part of the viewport to keep, in viewport CSS px (undefined = all of it).
      let vbox: Box | undefined;
      if (o.region) {
        // Region is in the latest image's pixels (or viewport CSS px if there is none).
        const m = getShotMapping(tabId);
        const pos0 = await send<ScrollPos>({ type: 'page/scrollPos' });
        const pageBox = m ? imageBoxToPage(m, o.region) : { ...o.region, x: o.region.x + pos0.x, y: o.region.y + pos0.y };
        vbox = await send<Box>({ type: 'page/toViewport', rect: pageBox });
      } else if (o.ref !== undefined) {
        const r = await send<{ rect: Rect; dpr: number }>({ type: 'page/rect', ref: o.ref });
        const pad = 8;
        vbox = { x: r.rect.x - pad, y: r.rect.y - pad, width: r.rect.width + pad * 2, height: r.rect.height + pad * 2 };
        await new Promise((res) => setTimeout(res, 120)); // let the scroll settle
      }
      const pos = await send<ScrollPos>({ type: 'page/scrollPos' });
      if (vbox) vbox = clampToViewport(vbox, pos.width, pos.height);
      if (o.marks) await send({ type: 'page/marks', show: true });
      let blob: Blob;
      try {
        blob = await visible();
      } finally {
        if (o.marks) await send({ type: 'page/marks', show: false }).catch(() => {});
      }
      const bmp = await createImageBitmap(blob);
      const bitmapWidth = bmp.width;
      bmp.close();
      const crop = vbox ? toDeviceCrop(vbox, pos.width, bitmapWidth) : undefined;
      // Zoom keeps native resolution (capped), so small text stays legible.
      const maxWidth = o.fullRes && crop ? Math.min(Math.ceil(crop.width), 2048) : opts.maxWidth;
      const image = await encodeJpeg(blob, maxWidth, o.fullRes ? 0.9 : 0.75, crop);
      const shown = vbox ?? { x: 0, y: 0, width: pos.width, height: pos.height };
      setShotMapping(tabId, mappingFor({ ...shown, x: shown.x + pos.x, y: shown.y + pos.y }, image.width, image.height));
      return {
        image,
        thumb: await encodeJpeg(blob, THUMB_WIDTH, 0.7, crop),
        note: [note, coordsNote(image)].filter(Boolean).join(' '),
        area: o.region ? 'region' : o.ref !== undefined ? `element [${o.ref}]` : 'visible area',
      };
    },
  };
}
