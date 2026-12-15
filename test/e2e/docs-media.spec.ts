/**
 * Regenerates the README / store screenshots and the demo GIF (docs/images). Not a test:
 *   npm run build && DOCS_MEDIA=1 npx playwright test docs-media
 * Uses the fake model server (named "qwen3:8b" on screen) and neutral demo pages.
 */
import { writeFileSync } from 'node:fs';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { applyPalette, GIFEncoder, quantize } from 'gifenc/dist/gifenc.esm.js';
import { startFakeOllama, type FakeOllama, type ScriptStep } from './fake-ollama';
import { startFixtures } from './fixtures-server';
import { browserFrame, FRAME, FRAME_TOP } from './browser-frame';
import { expect, openPanelFor, test, useProvider } from './extension';

test.skip(!process.env.DOCS_MEDIA, 'set DOCS_MEDIA=1 to regenerate docs/images');
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const OUT = 'docs/images';
const MODEL = 'qwen3:8b';
let ollama: FakeOllama;
let fixtures: { url: string; close: () => Promise<void> };
test.beforeAll(async () => {
  ollama = await startFakeOllama(0, { alias: MODEL });
  fixtures = await startFixtures();
});
test.afterAll(async () => {
  await ollama.close();
  await fixtures.close();
});

const W = 1280;
const H = 800;
const PANEL_W = 420;

async function size(page: Page, panel: Page, framed = false) {
  await page.setViewportSize({ width: W - PANEL_W, height: framed ? H - FRAME_TOP : H });
  await panel.setViewportSize({ width: PANEL_W, height: framed ? H - FRAME_TOP - FRAME.panelHeader : H });
}

const dataUrl = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`;

/** Page + side panel side by side, as one PNG. */
async function compose(composer: Page, page: Page, panel: Page): Promise<Buffer> {
  const [a, b] = await Promise.all([page.screenshot(), panel.screenshot()]);
  const png = await composer.evaluate(
    async ({ a, b, W, H, PANEL_W }) => {
      const load = (src: string) => new Promise<HTMLImageElement>((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d')!;
      g.drawImage(ia, 0, 0, W - PANEL_W, H);
      g.drawImage(ib, W - PANEL_W, 0, PANEL_W, H);
      g.fillStyle = '#d4d4d8';
      g.fillRect(W - PANEL_W - 1, 0, 1, H);
      return c.toDataURL('image/png').split(',')[1]!;
    },
    { a: dataUrl(a), b: dataUrl(b), W, H, PANEL_W },
  );
  return Buffer.from(png, 'base64');
}

interface Rgba { data: Uint8Array; w: number; h: number }

/** Page + side panel inside a drawn Chrome window with rounded, transparent corners, as pixels for the GIF. */
async function composeFramed(composer: Page, frame: Buffer, page: Page, panel: Page, gifWidth: number): Promise<Rgba> {
  const [a, b] = await Promise.all([page.screenshot(), panel.screenshot()]);
  const res = await composer.evaluate(
    async ({ f, a, b, W, H, PANEL_W, TOP, HEADER, R, w }) => {
      const load = (src: string) => new Promise<HTMLImageElement>((r) => { const i = new Image(); i.onload = () => r(i); i.src = src; });
      const [fi, ia, ib] = await Promise.all([load(f), load(a), load(b)]);
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const g = c.getContext('2d')!;
      g.beginPath();
      g.roundRect(0, 0, W, H, R);
      g.clip();
      g.drawImage(fi, 0, 0, W, H);
      g.drawImage(ia, 0, TOP, W - PANEL_W, H - TOP);
      g.drawImage(ib, W - PANEL_W, TOP + HEADER, PANEL_W, H - TOP - HEADER);
      g.fillStyle = '#d4d4d8';
      g.fillRect(W - PANEL_W - 1, TOP, 1, H - TOP);
      g.strokeStyle = '#b4bac6';
      g.lineWidth = 4; // half of it is clipped away
      g.beginPath();
      g.roundRect(0, 0, W, H, R);
      g.stroke();
      const h = Math.round((H * w) / W);
      const s = document.createElement('canvas');
      s.width = w;
      s.height = h;
      const sg = s.getContext('2d')!;
      sg.imageSmoothingQuality = 'high';
      sg.drawImage(c, 0, 0, w, h);
      const px = sg.getImageData(0, 0, w, h).data;
      let bin = '';
      for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
      return { rgba: btoa(bin), h };
    },
    { f: dataUrl(frame), a: dataUrl(a), b: dataUrl(b), W, H, PANEL_W, TOP: FRAME_TOP, HEADER: FRAME.panelHeader, R: FRAME.radius, w: gifWidth },
  );
  return { data: new Uint8Array(Buffer.from(res.rgba, 'base64')), w: gifWidth, h: res.h };
}

/** Encode frames as a looping GIF; the last palette slot is the transparent window corners. */
function encodeGif(frames: (Rgba & { delay: number })[]): Uint8Array {
  const CLEAR = 255;
  const enc = GIFEncoder();
  for (const [i, f] of frames.entries()) {
    const palette = quantize(f.data, CLEAR);
    const index = applyPalette(f.data, palette);
    while (palette.length <= CLEAR) palette.push([0, 0, 0]);
    for (let p = 0; p < index.length; p++) if (f.data[p * 4 + 3]! < 128) index[p] = CLEAR;
    enc.writeFrame(index, f.w, f.h, { palette, delay: f.delay, transparent: true, transparentIndex: CLEAR, ...(i === 0 ? { repeat: 0 } : {}) });
  }
  enc.finish();
  return enc.bytes();
}

async function send(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}

/** The demo task, captured over and over while it runs. `onFrame` gets the delay and whether the model is on its last step. */
async function runFinanceDemo(
  { context, worker, extensionId }: { context: BrowserContext; worker: Worker; extensionId: string },
  framed: boolean,
  onFrame: (composer: Page, page: Page, panel: Page, delay: number, lastStep: boolean) => Promise<void>,
) {
  await useProvider(worker, ollama.url, MODEL, { thinkLevel: 'low' });
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
  const composer = await context.newPage();
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/demo-drive.html`);
  await size(page, panel, framed);
  await page.bringToFront();
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible();

  let mark = false;
  ollama.script([
    { thinking: 'The file list shows a Finance folder. I will open it.', calls: [{ name: 'click', args: { ref: { $ref: 'button "Finance"' } } }], delayMs: 900 },
    {
      dynamic: () => {
        mark = true;
        return {
          thinking: 'Finance is open and lists four files. I have what the user asked for.',
          delayMs: 1600,
          calls: [{ name: 'done', args: { summary: 'Opened **Finance**. It has 4 files: Q3 budget.xlsx, Q4 budget.xlsx (newest, Dec 9), Invoices 2026.pdf and Tax notes.txt.' } }],
        };
      },
    },
  ]);

  const grab = (delay: number) => onFrame(composer, page, panel, delay, mark);
  for (let i = 0; i < 3; i++) await grab(500);
  await send(panel, 'Open the Finance folder and tell me what is in it');
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    // A fixed pace keeps the GIF's length and size the same on faster machines.
    await Promise.all([grab(350), page.waitForTimeout(120)]);
    if (await panel.getByRole('button', { name: 'Send' }).isVisible()) break;
  }
  await page.waitForTimeout(400);
  await grab(3500);
}

test('hero + result screenshots: "Open the Finance folder…"', async ({ context, worker, extensionId }) => {
  let hero: Buffer | undefined;
  let last: Buffer | undefined;
  await runFinanceDemo({ context, worker, extensionId }, false, async (composer, page, panel, _delay, lastStep) => {
    if (lastStep && !hero) {
      await page.waitForTimeout(500);
      hero = await compose(composer, page, panel);
    }
    last = await compose(composer, page, panel);
  });
  writeFileSync(`${OUT}/hero.png`, hero ?? last!);
  writeFileSync(`${OUT}/result.png`, last!);
});

test('demo GIF: the same task inside a Chrome window', async ({ context, worker, extensionId }) => {
  const frame = await browserFrame(context, { width: W, height: H, panelWidth: PANEL_W, title: 'Acme Drive', url: 'drive.acme.example/files' });
  const frames: (Rgba & { delay: number })[] = [];
  await runFinanceDemo({ context, worker, extensionId }, true, async (composer, page, panel, delay) => {
    frames.push({ ...(await composeFramed(composer, frame, page, panel, 880)), delay });
  });
  writeFileSync(`${OUT}/demo.gif`, encodeGif(frames));
});

test('how it works: "Open the Security folder", step by step', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, MODEL, { thinkLevel: 'low' });
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
  const composer = await context.newPage();
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/demo-drive.html`);
  await size(page, panel);
  await page.bringToFront();
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible();

  let reached = -1;
  const step = (i: number, s: ScriptStep): ScriptStep => ({
    dynamic: () => {
      reached = i;
      return s;
    },
  });
  ollama.script([
    step(0, { thinking: 'The list is long and Security is not in view. I will search for it.', calls: [{ name: 'find', args: { query: 'Security' } }] }),
    {
      dynamic: () => {
        reached = 1;
        return { thinking: 'Found it: the Security folder button. Clicking it.', calls: [{ name: 'click', args: { ref: { $ref: 'button "Security"' } } }], delayMs: 2500 };
      },
    },
    step(2, {
      thinking: 'The heading is now Security and it lists six files.',
      calls: [{ name: 'done', args: { summary: 'Opened **Security**. It has 6 files, including Access review Q4.xlsx, Incident runbook.docx and Pen test findings.xlsx.' } }],
      delayMs: 2500,
    }),
  ]);

  await send(panel, 'Open the Security folder');
  // Step 1: the find result (the model is thinking about the click).
  await expect.poll(() => reached, { timeout: 20_000 }).toBe(1);
  await expect(panel.getByText('find', { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(900);
  writeFileSync(`${OUT}/how-1-find.png`, await compose(composer, page, panel));
  // Step 2: clicked; the folder is open, the model is checking.
  await expect.poll(() => reached, { timeout: 20_000 }).toBe(2);
  await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible();
  await page.waitForTimeout(900);
  writeFileSync(`${OUT}/how-2-click.png`, await compose(composer, page, panel));
  // Step 3: done.
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(400);
  writeFileSync(`${OUT}/how-3-done.png`, await compose(composer, page, panel));
});

test('approval screenshot: buying asks first, target highlighted', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, MODEL, { thinkLevel: 'low' });
  const composer = await context.newPage();
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/checkout.html`);
  await size(page, panel);
  await page.bringToFront();
  ollama.script([
    { thinking: 'The order summary is filled in. Placing the order needs the user to approve.', calls: [{ name: 'click', args: { ref: { $ref: 'button "Place order' } } }] },
    { text: 'Understood: I did not place the order.' },
  ]);
  await send(panel, 'Place the order');
  await expect(panel.getByTestId('approval')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(600);
  writeFileSync(`${OUT}/approval.png`, await compose(composer, page, panel));
  await panel.getByTestId('approval').getByRole('button', { name: 'Deny' }).click();
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 20_000 });
});

test('Page Q&A screenshot', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, MODEL, { thinkLevel: 'low' });
  const composer = await context.newPage();
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
  await size(page, panel);
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  ollama.script([
    {
      thinking: 'The article argues for running models locally. I will pull out the main points.',
      text: 'The article makes three points:\n\n- **Privacy.** Pages and prompts never leave your computer.\n- **Cost.** No per-token bills; a 7–14B model runs on a laptop.\n- **Control.** You pick the model and it keeps working offline.\n\nIt also notes the trade-off: small models need clear, step-by-step tools to act reliably.',
    },
  ]);
  await send(panel, 'Summarize this article in three bullets');
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(300);
  writeFileSync(`${OUT}/ask.png`, await compose(composer, page, panel));
});

test('options screenshot: providers', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, MODEL);
  const options = await context.newPage();
  await options.setViewportSize({ width: W, height: H });
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html`);
  await options.getByLabel('Provider', { exact: true }).selectOption('anthropic');
  await options.getByLabel('API key').fill('sk-ant-xxxxxxxxxxxxxxxxxxxx');
  await options.evaluate(() => window.scrollTo(0, 0));
  await options.waitForTimeout(300);
  writeFileSync(`${OUT}/options.png`, await options.screenshot());
});
