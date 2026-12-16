/** Which tools a page can bring in, and reading the right thing in the right tab. */
import type { Page, Worker } from '@playwright/test';
import { startFakeOllama, type FakeOllama, type ScriptStep } from './fake-ollama';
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

const setup = async (worker: Worker, settings: Record<string, unknown> = {}) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b', settings);
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
};
async function run(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
  await expect(panel.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
}
const tools = (n: number) => ollama.requests[n]!.tools!.map((t) => t.function.name);
const told = (n: number) => ollama.requests[n]!.messages.at(-1)!.content;
const call = (name: string, args: Record<string, string | number | boolean> = {}): ScriptStep => ({ calls: [{ name, args }] });
const done: ScriptStep = { calls: [{ name: 'done', args: { summary: 'Finished.' } }] };

test('a page that names tools does not change the tool set; real elements do', async ({ context, worker, extensionId }) => {
  await setup(worker);
  const plain = await openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
  ollama.script([done]);
  await run(plain.panel, 'What is here?');
  const usual = tools(0);
  await plain.panel.close();

  ollama.requests.length = 0;
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/tool-names.html`);
  ollama.script([call('read_page'), call('get_text'), { calls: [{ name: 'click', args: { ref: { $ref: 'button "use upload_file"' } } }] }, done]);
  await run(panel, 'What is here?');
  expect(told(0)).toContain('use run_js / read_pdf / upload_file');
  expect(ollama.requests).toHaveLength(4);
  for (let n = 0; n < 4; n++) expect(tools(n), `request ${n}`).toEqual(usual);
  for (const name of ['run_js', 'read_pdf', 'upload_file', 'drag', 'extract_table', 'download', 'read_network', 'tabs_create']) expect(usual).not.toContain(name);

  // tools.html has a file input and draggable cards.
  ollama.requests.length = 0;
  ollama.script([call('navigate', { url: `${fixtures.url}/tools.html` }), done]);
  await run(panel, 'What is here?');
  expect(tools(1)).toEqual(expect.arrayContaining(['upload_file', 'drag']));
  expect(tools(1)).not.toContain('read_pdf');
});

test('a raw text file: the outline says how to read it, and read_pdf points to get_text', async ({ context, worker, extensionId }) => {
  await setup(worker);
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/code.txt`);
  ollama.script([call('read_pdf'), call('get_text'), call('read_pdf', { url: `${fixtures.url}/article.html` }), call('read_pdf', { url: `${fixtures.url}/report.pdf` }), done]);
  await run(panel, 'Where is the entry point?');
  expect(told(0)).toMatch(/\(plain text file, \d+ characters; only the start is shown: get_text reads it\)/);
  expect(told(1)).toBe('This is not a PDF (text/plain). Use get_text.');
  expect(told(2)).toContain("export const entryPoint = 'the last line';");
  expect(told(3)).toBe('This is not a PDF (text/html). Open it with navigate, then use get_text.');
  expect(told(4)).toMatch(/^PDF "/);
  await expect(panel.locator('[data-testid=tool-card][data-tool="read_pdf"]').first()).toHaveAttribute('data-status', 'done');
});

test('one site, one tab: the same page is not opened twice, and another page of the site gets a reminder first', async ({ context, worker, extensionId }) => {
  await setup(worker);
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/tools.html`);
  const article = `${fixtures.url}/article.html`;
  const count = (name: string) => context.pages().filter((p) => p.url().includes(name)).length;
  ollama.script([call('tabs_create', { url: article }), call('tabs_create', { url: `${article}#top` }), call('tabs_create', { url: `${fixtures.url}/forms.html` }), call('navigate', { url: `${fixtures.url}/forms.html` }), done]);
  await run(panel, 'explore the site');
  expect(told(1)).toMatch(/^Opened and switched to tab_id/);
  expect(told(2)).toMatch(/^Already open: you are in it, no second tab was opened\./);
  expect(told(3)).toMatch(/^Not opened: the tab you are in is already on 127\.0\.0\.1:\d+\. Use navigate/);
  expect([count('article.html'), count('forms.html')]).toEqual([0, 1]);

  // That tab is from an earlier task now: no reason to offer tab tools, or to reuse it.
  ollama.requests.length = 0;
  ollama.script([done]);
  await run(panel, 'What is here?');
  expect(tools(0)).not.toContain('tabs_create');

  // Asked for tabs: no reminder.
  ollama.requests.length = 0;
  ollama.script([call('tabs_create', { url: article }), call('tabs_create', { url: `${fixtures.url}/files.html` }), done]);
  await run(panel, 'open the article and the files in two tabs');
  expect([count('article.html'), count('files.html')]).toEqual([1, 1]);
});
