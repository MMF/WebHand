/**
 * Workflow recording: the content script reports semantic steps (role + name, never
 * passwords); navigations come from tabs.onUpdated. Each step gets a small screenshot.
 * State lives in session storage so the panel can show progress and it survives worker restarts.
 */
import { addStep, type RecordedStep } from '../shared/recordings';
import { encodeJpeg, toDataUrl } from './images';
import { sendToTab } from './page';

export const RECORDING_KEY = 'recording/active';

export interface ActiveRecording {
  tabId: number;
  windowId: number;
  startUrl: string;
  startedAt: number;
  steps: RecordedStep[];
}

async function get(): Promise<ActiveRecording | null> {
  return ((await chrome.storage.session.get(RECORDING_KEY))[RECORDING_KEY] as ActiveRecording | undefined) ?? null;
}
async function set(r: ActiveRecording | null): Promise<void> {
  if (r) await chrome.storage.session.set({ [RECORDING_KEY]: r });
  else await chrome.storage.session.remove(RECORDING_KEY);
}

/** Serialize step additions: events can arrive faster than storage writes. */
let queue: Promise<void> = Promise.resolve();
function enqueue(fn: () => Promise<void>): Promise<void> {
  queue = queue.then(fn, fn);
  return queue;
}

async function thumb(windowId: number): Promise<string | undefined> {
  try {
    const url = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 50 });
    const blob = await (await fetch(url)).blob();
    return toDataUrl(await encodeJpeg(blob, 320, 0.6));
  } catch {
    return undefined; // capture rate limit or protected page: the step still counts
  }
}

async function tellTab(tabId: number, on: boolean): Promise<void> {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (t?.id !== undefined) await sendToTab(t as chrome.tabs.Tab & { id: number }, { type: 'page/record', on }).catch(() => {});
}

export async function startRecording(tabId: number): Promise<ActiveRecording> {
  const tab = await chrome.tabs.get(tabId);
  const r: ActiveRecording = { tabId, windowId: tab.windowId, startUrl: tab.url ?? '', startedAt: Date.now(), steps: [] };
  r.steps = addStep(r.steps, { kind: 'navigate', url: tab.url ?? '', at: Date.now(), thumb: await thumb(tab.windowId) });
  await set(r);
  await tellTab(tabId, true);
  return r;
}

export async function stopRecording(): Promise<ActiveRecording | null> {
  await queue;
  const r = await get();
  if (!r) return null;
  await set(null);
  await tellTab(r.tabId, false);
  return r;
}

export function recordStep(fromTab: number, step: Omit<RecordedStep, 'at' | 'thumb'>): Promise<void> {
  return enqueue(async () => {
    const r = await get();
    if (!r || r.tabId !== fromTab) return;
    r.steps = addStep(r.steps, { ...step, at: Date.now(), thumb: await thumb(r.windowId) });
    await set(r);
  });
}

/** Navigations: a step, and re-arm the recorder in the new document. */
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!info.url && info.status !== 'complete') return;
  void get().then((r) => {
    if (!r || r.tabId !== tabId) return;
    if (info.url) void recordStep(tabId, { kind: 'navigate', url: info.url });
    if (info.status === 'complete') void tellTab(tabId, true);
    void tab;
  });
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void get().then((r) => {
    if (r?.tabId === tabId) void enqueue(async () => set({ ...r, tabId: -1 }));
  });
});
