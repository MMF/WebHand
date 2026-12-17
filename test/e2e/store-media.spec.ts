/**
 * Captures the raw material for the Chrome Web Store screenshots and the demo video. Not a test:
 *   npm run build && STORE_MEDIA=1 npx playwright test store-media
 * Writes 2x stills and timed video frames to store/raw/ (git-ignored); store/make-promo.mjs and store/make-video.mjs compose the artwork.
 * Uses the fake model server (named "qwen3:8b" on screen) and neutral demo pages.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { browserFrame, FRAME, FRAME_TOP } from './browser-frame';
import { expect, launchExtension, openPanelFor, test as base, useProvider } from './extension';
import { startFakeOllama, type FakeOllama, type ScriptStep } from './fake-ollama';
import { startFixtures } from './fixtures-server';

// Real-looking hosts, so the approval card doesn't say "127.0.0.1". They stand for https sites.
const HOSTS = ['drive.example', 'shop.example', 'blog.example'];
const test = base.extend({
  context: async ({}, use) => {
    const origins = HOSTS.map((h) => fixtures.url.replace('127.0.0.1', h)).join(',');
    const context = await launchExtension('', [`--host-resolver-rules=MAP *.example 127.0.0.1, MAP localhost:11434 ${new URL(ollama.url).host}`, `--unsafely-treat-insecure-origin-as-secure=${origins}`], false, 2);
    await use(context);
    await context.close();
  },
});
test.skip(!process.env.STORE_MEDIA, 'set STORE_MEDIA=1 to capture store media');
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const OUT = 'store/raw';
const MODEL = 'qwen3:8b';
const W = 1280;
const H = 800;
const PANEL_W = 420;
let ollama: FakeOllama;
let fixtures: { url: string; close: () => Promise<void> };
test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  ollama = await startFakeOllama(0, { alias: MODEL, solo: true });
  fixtures = await startFixtures();
});
test.afterAll(async () => {
  await ollama.close();
  await fixtures.close();
});

/** 2x frames of a page with their times, as fast as they come, until stop(). (CDP screencasts are 1x.) */
function film(page: Page, dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const frames: { file: string; t: number }[] = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      const t = Date.now() / 1000;
      const jpg = await page.screenshot({ type: 'jpeg', quality: 92, caret: 'initial' }).catch(() => undefined);
      if (!jpg) continue;
      const file = `${String(frames.length).padStart(5, '0')}.jpg`;
      writeFileSync(`${dir}/${file}`, jpg);
      frames.push({ file, t });
    }
  })();
  return async () => {
    on = false;
    await loop;
    return frames;
  };
}

interface Scene {
  name: string;
  host: string;
  fixture: string;
  tab: string;
  prompt: string;
  ask?: boolean;
  auto?: boolean;
  steps: ScriptStep[];
  /** The scene is over when this holds. */
  until: (panel: Page) => Promise<void>;
}

async function typeSlowly(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.click();
  await box.pressSequentially(text, { delay: 35 });
  await panel.waitForTimeout(350);
  await box.press('Enter');
}

async function play(context: BrowserContext, worker: Worker, extensionId: string, s: Scene) {
  await useProvider(worker, ollama.url, MODEL, { thinkLevel: 'low' });
  if (s.auto) await worker.evaluate((h) => chrome.storage.local.set({ sitePermissions: { [h]: 'auto' } }), s.host);
  // Drawn in a plain browser at its final size: resizing a 2x page can give a tiled screenshot.
  const plain = await chromium.launch();
  const frames2x = await plain.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  writeFileSync(`${OUT}/${s.name}-frame.png`, await browserFrame(frames2x, { width: W, height: H, panelWidth: PANEL_W, title: s.tab, url: s.host }));
  await plain.close();
  const url = `${fixtures.url.replace('127.0.0.1', s.host)}/${s.fixture}`;
  const { page, panel } = await openPanelFor(context, worker, extensionId, url);
  await page.setViewportSize({ width: W - PANEL_W, height: H - FRAME_TOP });
  await panel.setViewportSize({ width: PANEL_W, height: H - FRAME_TOP - FRAME.panelHeader });
  await page.bringToFront();
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible();
  // The fake model's speed and token counts mean nothing: leave them out.
  await panel.evaluate(() => {
    new MutationObserver(() => {
      for (const el of document.querySelectorAll<HTMLElement>('div, p, span')) if (!el.children.length && /tok\/s/.test(el.textContent ?? '')) el.style.visibility = 'hidden';
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  if (s.ask) await panel.getByRole('button', { name: 'Ask', exact: true }).click();

  const stopPage = film(page, `${OUT}/${s.name}-page`);
  const stopPanel = film(panel, `${OUT}/${s.name}-panel`);
  await page.waitForTimeout(700);
  const start = Date.now() / 1000;
  ollama.script(s.steps);
  await typeSlowly(panel, s.prompt);
  await s.until(panel);
  await page.waitForTimeout(800);
  const end = Date.now() / 1000;
  const frames = { start, end, page: await stopPage(), panel: await stopPanel() };
  writeFileSync(`${OUT}/${s.name}.json`, JSON.stringify(frames));

  // Stills: the page, and a shorter panel without the empty middle.
  writeFileSync(`${OUT}/${s.name}-page.png`, await page.screenshot());
  await panel.setViewportSize({ width: PANEL_W, height: 520 });
  await panel.waitForTimeout(400);
  writeFileSync(`${OUT}/${s.name}-panel.png`, await panel.screenshot());
  return { page, panel };
}

const sendVisible = (panel: Page) => expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });

test('act: open a folder', async ({ context, worker, extensionId }) => {
  await play(context, worker, extensionId, {
    name: 'act',
    host: 'drive.example',
    fixture: 'demo-drive.html',
    tab: 'Acme Drive',
    prompt: 'Open the Finance folder and tell me what is in it',
    auto: true,
    steps: [
      { thinking: 'The file list shows a Finance folder. I will open it.', calls: [{ name: 'click', args: { ref: { $ref: 'button "Finance"' } } }], delayMs: 900 },
      {
        thinking: 'Finance is open and lists four files. I have what the user asked for.',
        delayMs: 1600,
        calls: [{ name: 'done', args: { summary: 'Opened **Finance**. It has 4 files: Q3 budget.xlsx, Q4 budget.xlsx (newest, Dec 9), Invoices 2026.pdf and Tax notes.txt.' } }],
      },
    ],
    until: async (panel) => {
      await expect(panel.getByText('Task complete')).toBeVisible({ timeout: 30_000 });
      await sendVisible(panel);
    },
  });
});

test('approve: buying asks first', async ({ context, worker, extensionId }) => {
  const { panel } = await play(context, worker, extensionId, {
    name: 'approve',
    host: 'shop.example',
    fixture: 'demo-checkout.html',
    tab: 'Checkout',
    prompt: 'Place the order',
    auto: true,
    steps: [
      { thinking: 'The order summary is filled in. Placing the order needs the user to approve.', calls: [{ name: 'click', args: { ref: { $ref: 'button "Place order' } } }], delayMs: 900 },
      { text: 'Understood: I did not place the order.' },
    ],
    until: (panel) => expect(panel.getByTestId('approval')).toBeVisible({ timeout: 30_000 }),
  });
  await panel.getByTestId('approval').getByRole('button', { name: 'Deny' }).click();
  await sendVisible(panel);
});

test('ask: questions about the page', async ({ context, worker, extensionId }) => {
  await play(context, worker, extensionId, {
    name: 'ask',
    host: 'blog.example',
    fixture: 'demo-article.html',
    tab: 'Why local models matter',
    prompt: 'Summarize this article in three bullets',
    ask: true,
    steps: [
      {
        thinking: 'The article argues for running models locally. I will pull out the main points.',
        delayMs: 900,
        text: 'Three reasons to run models locally:\n\n- **Privacy.** Your data never leaves your machine.\n- **Cost.** Once the hardware is paid for, every token is free.\n- **Availability.** It works on a plane, or when a provider is down.\n\nThe trade-off: smaller models need more help, and memory is the main limit.',
      },
    ],
    until: async (panel) => {
      await expect(panel.getByText('The trade-off: smaller models')).toBeVisible({ timeout: 30_000 });
      await sendVisible(panel);
    },
  });
});

test('settings: local model, scheduled tasks', async ({ context, worker, extensionId }) => {
  await useProvider(worker, 'http://localhost:11434', MODEL);
  await worker.evaluate(() => {
    const at = (h: number, m: number) => {
      const d = new Date();
      d.setHours(h, m, 0, 0);
      return d.toISOString();
    };
    const run = { lastRun: Date.now() - 3600_000, lastStatus: 'ok' as const, enabled: true };
    return chrome.storage.local.set({
      schedules: [
        { id: 'a', name: 'Morning news brief', prompt: 'Summarize the five top stories.', url: 'https://news.example', repeat: 'daily', start: at(8, 0), days: [1, 2, 3, 4, 5], ...run },
        { id: 'b', name: 'Price watch', prompt: 'What does the keyboard cost now?', url: 'https://shop.example', repeat: 'hourly', start: at(0, 15), notify: 'condition', condition: 'The price is under $100', ...run },
        { id: 'c', name: 'Weekly report table', prompt: '/report', url: 'https://drive.example', repeat: 'weekly', weekday: 5, start: at(16, 30), ...run },
      ],
    });
  });
  const options = await context.newPage();
  await options.setViewportSize({ width: 1100, height: 720 });
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html`);
  await expect(options.getByLabel('Provider', { exact: true })).toBeVisible();
  await expect(options.getByText('Connected · 1 model')).toBeVisible();
  await expect(options.getByText('fake-')).toHaveCount(0);
  writeFileSync(`${OUT}/local.png`, await options.screenshot());
  await options.getByText('Scheduled tasks', { exact: true }).first().click();
  await options.waitForTimeout(400);
  writeFileSync(`${OUT}/schedules.png`, await options.screenshot());
});
