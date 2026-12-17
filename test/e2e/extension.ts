import { test as base, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));

/** Chromium with the built extension, on a profile folder ('' = temporary). */
export const launchExtension = (userDataDir: string, launchArgs: string[] = [], realViewport = false, deviceScaleFactor?: number): Promise<BrowserContext> =>
  chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, ...launchArgs],
    ...(realViewport ? { viewport: null } : {}),
    ...(deviceScaleFactor ? { deviceScaleFactor } : {}),
  });

/** Fixtures: a Chromium context with the built extension loaded, and its id. */
export const test = base.extend<{ context: BrowserContext; worker: Worker; extensionId: string; launchArgs: string[]; realViewport: boolean; userDataDir: string }>({
  /** Profile folder ('' = a fresh temporary one). */
  userDataDir: ['', { option: true }],
  /** Extra Chromium flags, e.g. --force-device-scale-factor=2 for Retina-like captures. */
  launchArgs: [[], { option: true }],
  /** No Playwright viewport emulation (real window size and DPR). */
  realViewport: [false, { option: true }],
  context: async ({ launchArgs, realViewport, userDataDir }, use) => {
    const context = await launchExtension(userDataDir, launchArgs, realViewport);
    await use(context);
    await context.close();
  },
  worker: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(worker);
  },
  extensionId: async ({ worker }, use) => {
    await use(new URL(worker.url()).host);
  },
});

export const expect = test.expect;

/**
 * Open `url` in a normal tab, then the side panel UI in a separate popup window pointed at
 * that tab's window (?window=id). Playwright can't open Chrome's real side panel.
 */
export async function openPanelFor(context: BrowserContext, worker: Worker, extensionId: string, url: string): Promise<{ page: Page; panel: Page }> {
  const page = await context.newPage();
  await page.goto(url);
  return { page, panel: await openPanelOn(context, worker, extensionId, page) };
}

/** The same for a tab that is already open. */
export async function openPanelOn(context: BrowserContext, worker: Worker, extensionId: string, page: Page): Promise<Page> {
  await page.bringToFront();
  const windowId = await worker.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({ url: u });
    const t = tabs[0];
    if (!t?.id) throw new Error(`tab not found for ${u}`);
    await chrome.tabs.update(t.id, { active: true });
    return t.windowId;
  }, page.url());
  const [panel] = await Promise.all([
    context.waitForEvent('page'),
    worker.evaluate(
      ({ id, w }) => chrome.windows.create({ url: `chrome-extension://${id}/src/sidepanel/index.html?window=${w}`, type: 'popup', width: 420, height: 760 }),
      { id: extensionId, w: windowId },
    ),
  ]);
  await panel.waitForLoadState();
  return panel;
}

export async function useProvider(worker: Worker, baseUrl: string, model: string, extra: Record<string, unknown> = {}): Promise<void> {
  await worker.evaluate(
    ({ baseUrl, model, extra }) => chrome.storage.local.set({ settings: { provider: { type: 'ollama', baseUrl, apiKey: '' }, defaultModel: model, autoModelTest: false, ...extra } }),
    { baseUrl, model, extra },
  );
}
