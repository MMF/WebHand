/**
 * Right-click: "Ask LocalPilot about this page / selection / image". Opens the side panel
 * (the click is the user gesture) and hands it a prompt via session storage.
 */
import { encodeJpeg } from './images';

export const COMPOSE_KEY = 'panel/compose';

export interface ComposeRequest {
  text: string;
  /** Send right away (Summarize) or let the user finish the question. */
  autoSend: boolean;
  /** Page Q&A: ask about it, don't act. */
  mode: 'ask';
  windowId: number;
  /** Base64 JPEG of a right-clicked image. */
  images?: string[];
  at: number;
}

function createMenus(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'lp-page', title: 'Ask LocalPilot about this page', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'lp-summarize', title: 'Summarize this page with LocalPilot', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'lp-selection', title: 'Ask LocalPilot about “%s”', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'lp-image', title: 'Ask LocalPilot about this image', contexts: ['image'] });
  });
}

chrome.runtime.onInstalled.addListener(createMenus);
chrome.runtime.onStartup.addListener(createMenus);

async function imageData(src: string): Promise<string | undefined> {
  try {
    const res = await fetch(src);
    if (!res.ok) return undefined;
    return (await encodeJpeg(await res.blob(), 1280, 0.8)).data;
  } catch {
    return undefined;
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.windowId) return;
  const windowId = tab.windowId;
  // Must run synchronously inside the click's user gesture.
  void chrome.sidePanel.open({ windowId }).catch(() => {});
  void (async () => {
    let req: ComposeRequest;
    const base = { mode: 'ask' as const, windowId, at: Date.now() };
    switch (info.menuItemId) {
      case 'lp-summarize':
        req = { ...base, text: 'Summarize this page: the main points in a few bullets.', autoSend: true };
        break;
      case 'lp-selection':
        req = { ...base, text: `About this selection on the page:\n> ${(info.selectionText ?? '').slice(0, 2000)}\n\n`, autoSend: false };
        break;
      case 'lp-image': {
        const data = info.srcUrl ? await imageData(info.srcUrl) : undefined;
        req = { ...base, text: data ? 'Describe this image and how it relates to the page.' : `About the image ${info.srcUrl ?? ''}: `, autoSend: Boolean(data), ...(data ? { images: [data] } : {}) };
        break;
      }
      default:
        req = { ...base, text: '', autoSend: false };
    }
    await chrome.storage.session.set({ [COMPOSE_KEY]: req });
  })();
});
