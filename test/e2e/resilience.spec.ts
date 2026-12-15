/** Recovering from cut-off model output, context warnings, and the model test. */
import type { Page } from '@playwright/test';
import { startFakeOllama, type ChatBody, type FakeOllama, type ScriptStep } from './fake-ollama';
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
  ollama.setLoaded({ context_length: 32768, runner: 'llamacpp' });
});

/** The exact error from the field. */
const CUT: ScriptStep = { error: 'llama-server returned invalid tool call arguments for "navigate": unexpected end of JSON input' };
const done = (summary: string): ScriptStep => ({ calls: [{ name: 'done', args: { summary } }] });
const nav = (): ScriptStep => ({ calls: [{ name: 'navigate', args: { url: `${fixtures.url}/forms.html` } }] });
const retries = (panel: Page) => panel.locator('[data-testid=tool-card][data-tool=model_retry]');
const size = (r: ChatBody | undefined) => JSON.stringify(r?.messages ?? []).length;

async function start(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}

async function open(context: Parameters<typeof openPanelFor>[0], worker: Parameters<typeof openPanelFor>[1], extensionId: string, extra: Record<string, unknown> = {}) {
  await useProvider(worker, ollama.url, 'fake-agent:8b', extra);
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
  return openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
}

test('a cut-off tool call (HTTP 500) after a navigation is retried, and the task finishes', async ({ context, worker, extensionId }) => {
  const { page, panel } = await open(context, worker, extensionId);
  ollama.script([nav(), CUT, { calls: [{ name: 'read_page', args: {} }] }, done('Opened the form page.')]);
  await start(panel, 'open the forms page');
  await expect(panel.getByTestId('result-card')).toContainText('Opened the form page.');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(retries(panel)).toHaveCount(1);
  await expect(retries(panel)).toContainText('Retried: model output was cut off');
  expect(page.url()).toContain('forms.html');
  // The first retry is the same request again, with a limit on the reply.
  expect(ollama.requests).toHaveLength(4);
  expect(ollama.requests[2]).toEqual(ollama.requests[1]);
  expect(ollama.requests[1]?.options).toMatchObject({ num_ctx: 32768, num_predict: 8192 });
  // After a full navigation: the new outline, and no diff.
  const result = ollama.requests[1]?.messages.at(-1)?.content ?? '';
  expect(result).toContain('Navigated to');
  expect(result).toContain('Page now');
  expect(result).not.toMatch(/Page content changed|New on the page/);
});

test('repeated failures: less context and low thinking, then plain JSON calls', async ({ context, worker, extensionId }) => {
  const { page, panel } = await open(context, worker, extensionId, { thinkLevel: 'high' });
  ollama.script([{ calls: [{ name: 'get_text', args: {} }] }, nav(), CUT, CUT, CUT, { text: '```json\n{"tool": "done", "args": {"summary": "Finished in JSON mode.", "actions_claimed": []}}\n```' }]);
  await start(panel, 'open the forms page');
  await expect(panel.getByTestId('result-card')).toContainText('Finished in JSON mode.');
  await expect(retries(panel)).toHaveCount(3);
  expect(page.url()).toContain('forms.html');
  const [, , first, second, third, fourth] = ollama.requests;
  expect([first?.think, second?.think, third?.think]).toEqual(['high', 'high', 'low']);
  expect(size(third)).toBeLessThan(size(second));
  expect(third?.tools?.length).toBeGreaterThan(0);
  expect(fourth?.tools).toBeUndefined();
  expect(fourth?.messages[0]?.content).toContain('How to call tools');
  expect(fourth?.messages.some((m) => m.role === 'tool')).toBe(false);
});

test('when nothing helps, the error says how big the request was and what ran it', async ({ context, worker, extensionId }) => {
  const { panel } = await open(context, worker, extensionId);
  ollama.script([CUT, CUT, CUT, CUT]);
  await start(panel, 'open the forms page');
  const alert = panel.getByRole('alert');
  await expect(alert).toContainText('WebHand asked 4 times');
  await expect(alert).toContainText(/prompt ~[\d,]+ tokens \(estimate\) · reply up to [\d,]+ · num_ctx 32,768 · model fake-agent:8b · runner llama/);
});

test('a long answer that hits the reply limit is continued', async ({ context, worker, extensionId }) => {
  const { panel } = await open(context, worker, extensionId);
  ollama.script([{ text: 'The first half, ', cut: true }, { text: 'and the second half.' }]);
  await start(panel, 'tell me about this article');
  await expect(panel.getByTestId('assistant-message')).toContainText('The first half, and the second half.');
  expect(ollama.requests[1]?.messages.at(-1)?.content).toContain('Continue exactly where it stopped');
});

test('panel: runner and context on hover, low-context warning, one-time community notice', async ({ context, worker, extensionId }) => {
  ollama.setLoaded({ context_length: 16384, runner: 'mlx' });
  const { panel } = await open(context, worker, extensionId, { numCtx: 16384, numCtxAuto: false });
  await expect(panel.getByLabel('Model', { exact: true })).toHaveAttribute('title', /Runner: mlx\nContext loaded: 16,384 tokens/);
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('what is this article about?');
  await expect(panel.getByTestId('context-hint')).toHaveCount(0);
  await box.fill('click the first link');
  await expect(panel.getByTestId('context-hint')).toHaveText('Context is 16K. Long tasks may fail. Open settings');
  const [settings] = await Promise.all([context.waitForEvent('page'), panel.getByTestId('context-hint').getByRole('button').click()]);
  await expect(settings.getByRole('heading', { level: 1 })).toHaveText('Models');

  const notice = panel.getByTestId('community-notice');
  await expect(notice).toHaveCount(0);
  const use = (model: string) => worker.evaluate(async (m) => {
    const { settings: s } = (await chrome.storage.local.get('settings')) as { settings: object };
    await chrome.storage.local.set({ settings: { ...s, defaultModel: m } });
  }, model);
  await use('hf.co/someone/Model-uncensored-GGUF:Q4');
  await expect(notice).toContainText('Community model. Tool calling may be less reliable; run the model test first.');
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
  await panel.reload();
  await expect(panel.getByLabel('Model', { exact: true })).toHaveValue(/uncensored/);
  await expect(notice).toHaveCount(0);
});

/** Answers the model test the way a capable model would. */
const goodModel: ScriptStep[] = [
  { calls: [{ name: 'navigate', args: { url: 'https://example.com/search?q=blue+shoes&page=2' } }] },
  { calls: [{ name: 'create_invoice', args: { customer: { name: 'Mona Adel', email: 'mona@example.com' }, items: [{ name: 'desk', quantity: 1, price: 250 }, { name: 'chair', quantity: 4, price: 80 }] } }] },
  { dynamic: (m) => ({ text: m.at(-1)?.images?.length ? 'A blue triangle with 4827 next to it.' : 'no image' }) },
  ...Array.from({ length: 10 }, (): ScriptStep => ({ calls: [{ name: 'click', args: { ref: { $ref: 'button "Continue"' } } }] })),
  { text: 'The confirmation code is QX-7315.' },
];

test('settings: the model test shows each check and the speed', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/options/index.html#models`);
  ollama.script(goodModel);
  await page.getByRole('button', { name: 'Test model for agent use' }).click();
  const box = page.getByTestId('model-test');
  await expect(box.getByTestId('model-test-status')).toContainText(/5 of 5 passed · 10\.0 tok\/s/);
  await expect(box.locator('[data-status=pass]')).toHaveCount(5);
  await expect(box.locator('[data-check=context]')).toContainText('32,768 tokens, llama runner');
  await expect(box.locator('[data-check=tool-call]')).toContainText(/out of 17 tools \(~[\d,]+ tokens of definitions\)/);

  ollama.script([CUT, ...goodModel.slice(1)]);
  await page.getByRole('button', { name: 'Test model for agent use' }).click();
  await expect(box.getByTestId('model-test-status')).toContainText('4 of 5 passed');
  await expect(box.locator('[data-check=tool-call][data-status=fail]')).toContainText('unexpected end of JSON input');
});

test('changing the default model runs the test; starting a task stops it', async ({ context, worker, extensionId }) => {
  const { panel } = await open(context, worker, extensionId, { autoModelTest: true });
  const state = (m: string) => worker.evaluate(async (id) => ((await chrome.storage.local.get('modelTests')) as { modelTests?: Record<string, { state: string }> }).modelTests?.[id]?.state, m);
  expect(await state('fake-agent:8b')).toBeUndefined(); // the first pick is not a change
  ollama.script(goodModel);
  await panel.getByLabel('Model', { exact: true }).selectOption('fake-other:8b');
  await expect.poll(() => state('fake-other:8b')).toBe('done');

  ollama.script([{ text: 'too slow', delayMs: 5000 }, { text: 'Hello.' }]);
  ollama.requests.length = 0;
  await panel.getByLabel('Model', { exact: true }).selectOption('fake-agent:8b');
  await expect.poll(() => ollama.requests.length).toBe(1);
  await start(panel, 'say hello');
  await expect(panel.getByTestId('assistant-message')).toContainText('Hello.');
  expect(await state('fake-agent:8b')).toBe('stopped');
});
