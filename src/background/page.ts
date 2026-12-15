import { LocalPilotError } from '../shared/errors';
import type { ContentRequest, ContentResponse, PageSnapshot, PageText, Rect, SnapshotOptions } from '../shared/pageProtocol';
import type { PageDriver, ScreenshotOptions, ScreenshotResult } from '../tools/types';
import { withDebugger } from './cdp';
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

function restricted(url: string | undefined): LocalPilotError {
  const where = url ? new URL(url).protocol.replace(':', '') : 'this';
  return new LocalPilotError({
    code: 'PAGE_RESTRICTED',
    message: url?.startsWith('file:')
      ? 'LocalPilot can’t read local files unless you enable “Allow access to file URLs” for it on chrome://extensions.'
      : `Chrome doesn’t allow extensions to read ${where === 'https' ? 'the Chrome Web Store' : `${where}:// pages`}. Switch to a normal web page.`,
    detail: url,
  });
}

export async function activeTab(windowId: number): Promise<chrome.tabs.Tab & { id: number }> {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (!tab?.id) throw new LocalPilotError({ code: 'NO_TAB', message: 'No active tab in this window.' });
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

export async function sendToTab<T>(tab: chrome.tabs.Tab & { id: number }, req: ContentRequest): Promise<T> {
  if (isRestrictedUrl(tab.url)) throw restricted(tab.url);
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
    throw new LocalPilotError({ code: /no longer exists/.test(res.error) ? 'STALE_REF' : 'UNKNOWN', message: res.error });
  }
  if (req.type === 'page/snapshot') recordRefMax(tab.id, (res.value as { maxRef?: number }).maxRef);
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
      if (!data) throw new LocalPilotError({ code: 'UNKNOWN', message: 'The agent’s tab is in the background and Chrome would not render a screenshot of it. Switch to that tab to take one.' });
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
      let note: string | undefined;
      if (o.fullPage) {
        try {
          const blob = await withDebugger(tabId, async (cdp) => {
            const m = await cdp<{ cssContentSize: { width: number; height: number } }>('Page.getLayoutMetrics');
            const width = Math.ceil(m.cssContentSize.width);
            const height = Math.min(Math.ceil(m.cssContentSize.height), 12_000);
            if (m.cssContentSize.height > height) note = `Page is very tall; captured the top ${height}px.`;
            const shot = await cdp<{ data: string }>('Page.captureScreenshot', {
              format: 'png',
              captureBeyondViewport: true,
              clip: { x: 0, y: 0, width, height, scale: 1 },
            });
            return new Blob([bytesFromBase64(shot.data)], { type: 'image/png' });
          });
          return { image: await encodeJpeg(blob, opts.maxWidth), thumb: await encodeJpeg(blob, THUMB_WIDTH, 0.7), note, area: 'full page' };
        } catch (err) {
          if (!(err instanceof LocalPilotError) || err.code !== 'DEBUGGER_REFUSED') throw err;
          note = `${err.message} Captured the visible area instead.`;
        }
      }

      let crop: { x: number; y: number; width: number; height: number } | undefined;
      if (o.ref !== undefined) {
        const r = await send<{ rect: Rect; dpr: number }>({ type: 'page/rect', ref: o.ref });
        const pad = 8;
        crop = {
          x: (r.rect.x - pad) * r.dpr,
          y: (r.rect.y - pad) * r.dpr,
          width: (r.rect.width + pad * 2) * r.dpr,
          height: (r.rect.height + pad * 2) * r.dpr,
        };
        await new Promise((res) => setTimeout(res, 120)); // let the scroll settle
      }
      if (o.marks) await send({ type: 'page/marks', show: true });
      let blob: Blob;
      try {
        blob = await visible();
      } finally {
        if (o.marks) await send({ type: 'page/marks', show: false }).catch(() => {});
      }
      if (o.region) {
        // Device pixels per CSS px, from the capture itself.
        const bmp = await createImageBitmap(blob);
        const t = await tab();
        const dpr = t.width ? bmp.width / t.width : 1;
        bmp.close();
        crop = { x: o.region.x * dpr, y: o.region.y * dpr, width: o.region.width * dpr, height: o.region.height * dpr };
      }
      // Zoom keeps native resolution (capped), so small text stays legible.
      const maxWidth = o.fullRes && crop ? Math.min(Math.ceil(crop.width), 2048) : opts.maxWidth;
      return {
        image: await encodeJpeg(blob, maxWidth, o.fullRes ? 0.9 : 0.75, crop),
        thumb: await encodeJpeg(blob, THUMB_WIDTH, 0.7, crop),
        note,
        area: o.region ? 'region' : o.ref !== undefined ? `element [${o.ref}]` : 'visible area',
      };
    },
  };
}
