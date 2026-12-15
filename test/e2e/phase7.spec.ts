/** Phase 7: read_console, read_network, extract_table, download, run_js (opt-in), resize_window, record_gif. */
import type { Page, Worker } from '@playwright/test';
import { startFakeOllama, type FakeOllama } from './fake-ollama';
import { startFixtures } from './fixtures-server';
import { expect, openPanelFor, test, useProvider } from './extension';

let ollama: FakeOllama;
let fixtures: { url: string; close: () => Promise<void> };
test.beforeAll(async () => {
  ollama = await startFakeOllama();
  fixtures = await startFixtures();
});
test.afterAll(async () => {
  await ollama.close();
  await fixtures.close();
});
test.beforeEach(() => {
  ollama.requests.length = 0;
  ollama.script([]);
});

async function start(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}
const idle = async (panel: Page) => {
  await expect.poll(() => ollama.requests.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 45_000 });
};
const auto = (worker: Worker) => worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
const toolMsg = (i: number) => ollama.requests[i]!.messages.at(-1)!.content;

test('debugging: read_console and read_network see the warning, the 404 and the crash', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await auto(worker);
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/devtools.html`);
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Load stats"' } } }] },
    { calls: [{ name: 'read_console', args: { level: 'warning' } }] },
    { calls: [{ name: 'read_network', args: { status: '4xx' } }] },
    { calls: [{ name: 'read_console', args: { pattern: 'nothing-like-this' } }] },
    { text: 'The stats request 404s and the chart crashes.' },
  ]);
  await start(panel, 'why are the stats broken?');
  await idle(panel);
  const con = toolMsg(2);
  expect(con).toContain('[warning] Stats cache is stale');
  expect(con).toContain('[error] Stats failed with HTTP 404');
  expect(con).toMatch(/\[error\] \(exception\) .*Chart render crashed/);
  expect(con).toContain('<untrusted'); // console text is page data
  const net = toolMsg(3);
  expect(net).toMatch(/GET 404 Fetch .*\/api\/stats\.json/);
  expect(net).not.toMatch(/GET 200 .*devtools\.html/); // only 4xx
  expect(toolMsg(4)).toContain('No console messages matching /nothing-like-this/');
});

test('extract_table → CSV/JSON (table and ARIA grid), then download asks first and saves the file', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await auto(worker);
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/devtools.html`);
  const csv = 'Region,Q1,Q2\nNorth,"1,200","1,350"';
  ollama.script([
    { calls: [{ name: 'extract_table', args: {} }] },
    { calls: [{ name: 'extract_table', args: { ref: { $ref: 'grid "Team members"' }, format: 'json' } }] },
    { calls: [{ name: 'download', args: { content: csv, filename: 'sales.csv' } }] },
    { text: 'Saved sales.csv.' },
  ]);
  await start(panel, 'save the sales table as CSV');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('Download "sales.csv"', { timeout: 20_000 });
  const t1 = toolMsg(1);
  expect(t1).toContain('Table "Quarterly sales": 3 rows + header; 1 other table(s)');
  expect(t1).toContain('Region,Q1,Q2\nNorth,"1,200","1,350"\n"South, coastal",980,"1,010"\nWest,"""Pending""","1,440"');
  expect(toolMsg(2)).toContain('"Name": "Ada"');
  expect(toolMsg(2)).toContain('"Role": "Lead"');
  // Even in "act without asking" mode, a download needs approval.
  await approval.getByRole('button', { name: 'Approve' }).click();
  await idle(panel);
  const result = toolMsg(3);
  // (Playwright stores downloads under GUID names; Chrome itself uses sales.csv.)
  expect(result).toMatch(/Downloaded to .* \(34 bytes\)/);
  const file = /Downloaded to (.*?) \(/.exec(result)![1]!;
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(file, 'utf8')).toBe(csv);
});

test('run_js: hidden by default; when allowed in settings, it asks with the code on Ask sites and runs directly in Auto', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await auto(worker);
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/devtools.html`);
  ollama.script([{ calls: [{ name: 'run_js', args: { code: 'return document.title' } }] }, { text: 'ok' }]);
  await start(panel, 'title?');
  await idle(panel);
  expect(ollama.requests[0]!.tools!.map((t) => t.function.name)).not.toContain('run_js');
  expect(toolMsg(1)).toContain('run_js is turned off in WebHand settings');

  // Turn it on in settings.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html#developer`);
  await options.getByLabel('Allow the run_js tool').check();
  await options.getByRole('button', { name: 'Save' }).click();
  await expect(options.getByText('Saved')).toBeVisible();
  await options.close();

  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: {} })); // Ask before acting
  ollama.requests.length = 0;
  ollama.script([
    { calls: [{ name: 'run_js', args: { code: 'return { title: document.title, rows: document.querySelectorAll("tbody tr").length }' } }] },
    { calls: [{ name: 'run_js', args: { code: 'throw new Error("boom")' } }] },
    { text: 'done' },
  ]);
  await start(panel, 'count rows with js');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('Run JavaScript in this page');
  await expect(approval).toContainText('querySelectorAll("tbody tr")');
  await approval.getByRole('button', { name: 'Approve' }).click();
  // Approval is per run: the second one asks again.
  await expect(approval).toContainText('throw new Error("boom")');
  await approval.getByRole('button', { name: 'Approve' }).click();
  await idle(panel);
  expect(ollama.requests[0]!.tools!.map((t) => t.function.name)).toContain('run_js');
  expect(toolMsg(1)).toContain('"title": "Sales dashboard"');
  expect(toolMsg(1)).toContain('"rows": 3');
  expect(toolMsg(2)).toContain('The script threw: Error: boom');

  await auto(worker);
  ollama.requests.length = 0;
  ollama.script([{ calls: [{ name: 'run_js', args: { code: 'return document.title' } }] }, { text: 'done' }, { text: 'done' }]);
  await start(panel, 'title with js');
  await idle(panel); // an approval would wait here
  await expect(approval).toHaveCount(0);
  expect(toolMsg(1)).toContain('Sales dashboard');
});

test('resize_window: mobile preset changes the layout, and it is reset when the task ends', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await auto(worker);
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/devtools.html`);
  const before = await page.evaluate(() => innerWidth);
  let during = { w: 0, mobile: false };
  ollama.script([
    { calls: [{ name: 'resize_window', args: { preset: 'mobile' } }] },
    {
      dynamic: () => {
        void page.evaluate(() => ({ w: innerWidth, mobile: matchMedia('(max-width: 600px)').matches })).then((d) => (during = d));
        return { text: 'On mobile it shows the mobile layout.' };
      },
    },
  ]);
  await start(panel, 'check the mobile layout');
  await idle(panel);
  expect(toolMsg(1)).toContain('Viewport is now 390×844 (mobile, touch)');
  // (The page's own resize handler only runs once the tab renders; the test tab is behind the panel window.)
  await expect.poll(() => during).toEqual({ w: 390, mobile: true });
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(before);
});

test('record_gif: frames before/after each action, offered as a download in the panel', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await auto(worker);
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/forms.html`);
  ollama.script([
    { calls: [{ name: 'record_gif', args: { action: 'start' } }] },
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Full name"' }, text: 'Ada' } }] },
    { calls: [{ name: 'scroll', args: { direction: 'down' } }] },
    { calls: [{ name: 'record_gif', args: { action: 'stop', filename: 'fill form' } }] },
    { text: 'Here is the recording.' },
  ]);
  await start(panel, 'fill the name and record it');
  await idle(panel);
  // start frame + 2 per action.
  expect(toolMsg(4)).toContain('The GIF (5 frames');
  const link = panel.getByTestId('tool-file').getByRole('link', { name: 'Download fill form.gif' });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute('href'))!;
  const bytes = Buffer.from(href.split(',')[1]!, 'base64');
  expect(bytes.subarray(0, 6).toString('latin1')).toBe('GIF89a');
});
