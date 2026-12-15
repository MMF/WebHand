/**
 * Regenerates the README / store screenshots and the demo GIF (docs/images). Not a test:
 *   npm run build && DOCS_MEDIA=1 npx playwright test docs-media
 * Uses the fake model server (named "qwen3:8b" on screen) and neutral demo pages.
 */
import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { applyPalette, GIFEncoder, quantize } from 'gifenc/dist/gifenc.esm.js';
import { startFakeOllama, type FakeOllama, type ScriptStep } from './fake-ollama';
import { startFixtures } from './fixtures-server';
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

async function size(page: Page, panel: Page) {
  await page.setViewportSize({ width: W - PANEL_W, height: H });
  await panel.setViewportSize({ width: PANEL_W, height: H });
}

/** Page + side panel side by side, as one PNG (and optionally RGBA pixels for the GIF). */
async function compose(composer: Page, page: Page, panel: Page, gifWidth?: number): Promise<{ png: Buffer; rgba?: { data: Uint8Array; w: number; h: number } }> {
  const [a, b] = await Promise.all([page.screenshot(), panel.screenshot()]);
  const res = await composer.evaluate(
    async ({ a, b, W, H, PANEL_W, gifWidth }) => {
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
      const png = c.toDataURL('image/png').split(',')[1]!;
      if (!gifWidth) return { png };
      const h = Math.round((H * gifWidth) / W);
      const s = document.createElement('canvas');
      s.width = gifWidth;
      s.height = h;
      const sg = s.getContext('2d')!;
      sg.imageSmoothingQuality = 'high';
      sg.drawImage(c, 0, 0, gifWidth, h);
      const px = sg.getImageData(0, 0, gifWidth, h).data;
      let bin = '';
      for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
      return { png, rgba: btoa(bin), w: gifWidth, h };
    },
    { a: `data:image/png;base64,${a.toString('base64')}`, b: `data:image/png;base64,${b.toString('base64')}`, W, H, PANEL_W, gifWidth },
  );
  return {
    png: Buffer.from(res.png, 'base64'),
    ...(res.rgba ? { rgba: { data: new Uint8Array(Buffer.from(res.rgba, 'base64')), w: res.w!, h: res.h! } } : {}),
  };
}

async function send(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}

test('hero screenshot + demo GIF: "Open the Finance folder…"', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, MODEL, { thinkLevel: 'low' });
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
  const composer = await context.newPage();
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/demo-drive.html`);
  await size(page, panel);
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

  const frames: { data: Uint8Array; w: number; h: number; delay: number }[] = [];
  let hero: Buffer | undefined;
  const grab = async (delay: number) => {
    const f = await compose(composer, page, panel, 880);
    if (f.rgba) frames.push({ ...f.rgba, delay });
    return f.png;
  };
  for (let i = 0; i < 3; i++) await grab(500);
  await send(panel, 'Open the Finance folder and tell me what is in it');
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const png = await grab(350);
    if (mark && !hero) {
      await page.waitForTimeout(500);
      hero = await grab(600);
    }
    if (await panel.getByRole('button', { name: 'Send' }).isVisible()) break;
  }
  await page.waitForTimeout(400);
  const final = await grab(3500);
  writeFileSync(`${OUT}/hero.png`, hero ?? final);
  writeFileSync(`${OUT}/result.png`, final);

  const enc = GIFEncoder();
  for (const [i, f] of frames.entries()) {
    const palette = quantize(f.data, 256);
    enc.writeFrame(applyPalette(f.data, palette), f.w, f.h, { palette, delay: f.delay, ...(i === 0 ? { repeat: 0 } : {}) });
  }
  enc.finish();
  writeFileSync(`${OUT}/demo.gif`, enc.bytes());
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
  writeFileSync(`${OUT}/how-1-find.png`, (await compose(composer, page, panel)).png);
  // Step 2: clicked; the folder is open, the model is checking.
  await expect.poll(() => reached, { timeout: 20_000 }).toBe(2);
  await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible();
  await page.waitForTimeout(900);
  writeFileSync(`${OUT}/how-2-click.png`, (await compose(composer, page, panel)).png);
  // Step 3: done.
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(400);
  writeFileSync(`${OUT}/how-3-done.png`, (await compose(composer, page, panel)).png);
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
  writeFileSync(`${OUT}/approval.png`, (await compose(composer, page, panel)).png);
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
  writeFileSync(`${OUT}/ask.png`, (await compose(composer, page, panel)).png);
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
