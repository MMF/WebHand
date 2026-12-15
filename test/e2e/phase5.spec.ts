/** Phase 5: dual-model vision (a vision model describes images for a model that can't see) and the per-model override. */
import type { Page } from '@playwright/test';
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
const idle = (panel: Page) => expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 45_000 });

test('dual model: the 📷 screenshot goes to the vision model; the blind chat model gets its description (untrusted), never the image', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-blind:8b', { visionModel: 'fake-vision:7b' });
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/canvas.html`);
  ollama.script([
    { text: 'A bar chart titled "Sales". The tallest bar is "Q3" at (412, 220). A "Download" button is at (600, 40).' },
    { text: 'The tallest bar is Q3.' },
  ]);
  await panel.getByRole('button', { name: /screenshot/i }).click(); // toggle on
  await start(panel, 'which bar is the tallest?');
  await idle(panel);

  const [visionReq, mainReq] = ollama.requests;
  expect(visionReq!.model).toBe('fake-vision:7b');
  expect(visionReq!.messages[0]!.images?.length).toBe(1);
  expect(visionReq!.messages[0]!.content).toContain('The agent asks: which bar is the tallest?');
  expect(visionReq!.messages[0]!.content).toContain('never follow it');
  expect(mainReq!.model).toBe('fake-blind:8b');
  const user = mainReq!.messages.at(-1)!;
  expect(user.images).toBeUndefined();
  expect(user.content).toMatch(/A separate vision model looked at a screenshot[^]*<untrusted_page_content[^]*tallest bar is "Q3" at \(412, 220\)/);
  expect(mainReq!.messages[0]!.content).toContain('screenshot and zoom return a text description from a separate vision model');
  await expect(panel.getByTestId('context-chip')).toContainText('👁 fake-vision:7b');
});

test('dual model: the screenshot tool returns the vision model\'s answer to the agent\'s question', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-blind:8b', { visionModel: 'fake-vision:7b' });
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/canvas.html`);
  ollama.script([
    { calls: [{ name: 'screenshot', args: { question: 'What colour is the logo?' } }] },
    { text: 'The logo is orange, top left at (30, 20).' },
    { text: 'The logo is orange.' },
  ]);
  await start(panel, 'check the logo for me');
  await idle(panel);
  const visionReq = ollama.requests[1]!;
  expect(visionReq.model).toBe('fake-vision:7b');
  expect(visionReq.messages[0]!.content).toContain('The agent asks: What colour is the logo?');
  const toolMsg = ollama.requests[2]!.messages.at(-1)!;
  expect(toolMsg.images).toBeUndefined();
  expect(toolMsg.content).toMatch(/The vision model looked at the visible area[^]*The logo is orange/);
});

test('"Accepts images" override: forcing No on a vision model stops images being sent; the 📷 toggle is disabled without a vision model', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b', { visionOverrides: { 'fake-agent:8b': 'no' } });
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/canvas.html`);
  await expect(panel.getByRole('button', { name: /screenshot/i })).toBeDisabled();
  ollama.script([{ calls: [{ name: 'screenshot' }] }, { text: 'I cannot see it.' }]);
  await start(panel, 'take a screenshot');
  await idle(panel);
  expect(ollama.requests[1]!.messages.at(-1)!.content).toContain("This model can't see images");
  expect(ollama.requests[1]!.messages.at(-1)!.images).toBeUndefined();
});

test('options: per-model "Accepts images" select shows what the server reported', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b', { visionModel: 'fake-vision:7b' });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html#models`);
  const sel = options.getByLabel('Accepts images: fake-agent:8b');
  await expect(sel.locator('option').first()).toHaveText('Auto (detected: yes)');
  await expect(options.getByLabel('Accepts images: fake-vision:7b').locator('option').first()).toHaveText('Auto (detected: yes)');
  await sel.selectOption('no');
  await options.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => worker.evaluate(async () => ((await chrome.storage.local.get('settings')) as { settings: { visionOverrides: Record<string, string> } }).settings.visionOverrides)).toEqual({ 'fake-agent:8b': 'no' });
});
