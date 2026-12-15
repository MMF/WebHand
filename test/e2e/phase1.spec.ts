import { startFakeOllama, type FakeOllama } from './fake-ollama';
import { expect, test } from './extension';

let ollama: FakeOllama;
test.beforeAll(async () => void (ollama = await startFakeOllama()));
test.afterAll(async () => ollama.close());
test.beforeEach(() => ollama.setStrictOrigins(false));

test('settings page: test connection lists models with capabilities', async ({ context, extensionId, worker }) => {
  // Start from a provider that isn't the real local Ollama (which may be running).
  await worker.evaluate(() => chrome.storage.local.set({ settings: { provider: { type: 'ollama', baseUrl: 'http://127.0.0.1:9', apiKey: '' } } }));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/options/index.html`);
  await page.getByLabel('Base URL').fill(ollama.url);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('Connected · 2 models')).toBeVisible();
  await expect(page.locator('li', { hasText: 'fake-agent:8b' }).getByText('tools', { exact: true })).toBeVisible();
  await expect(page.locator('li', { hasText: 'fake-vision:7b' }).getByText('vision', { exact: true })).toBeVisible();
  // No default model saved yet: the tool-capable one is preselected.
  await expect(page.getByLabel('Default model')).toHaveValue('fake-agent:8b');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await page.screenshot({ path: 'test-results/phase1-options.png', fullPage: true });
});

test('side panel: streams a reply, then Stop aborts a slow one', async ({ context, extensionId, worker }) => {
  await worker.evaluate(
    (url) => chrome.storage.local.set({ settings: { provider: { type: 'ollama', baseUrl: url, apiKey: '' }, defaultModel: 'fake-agent:8b' } }),
    ollama.url,
  );
  const page = await context.newPage();
  await page.setViewportSize({ width: 420, height: 720 });
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await expect(page.getByLabel('Model')).toHaveValue('fake-agent:8b');

  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('hello there');
  await box.press('Enter');
  await expect(page.getByText('This reply is streamed.')).toBeVisible();
  await expect(page.getByText(/tok\/s/)).toBeVisible();
  await expect(page.getByText('Thoughts')).toBeVisible();

  await box.fill('be slow');
  await box.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByText('Stopped.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await page.screenshot({ path: 'test-results/phase1-sidepanel.png' });
});

test('side panel: Ollama 403 shows the CORS fix and links to setup help', async ({ context, extensionId, worker }) => {
  ollama.setStrictOrigins(true);
  await worker.evaluate(
    (url) => chrome.storage.local.set({ settings: { provider: { type: 'ollama', baseUrl: url, apiKey: '' }, defaultModel: 'fake-agent:8b' } }),
    ollama.url,
  );
  const page = await context.newPage();
  await page.setViewportSize({ width: 420, height: 720 });
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  // Listing models already detects it (POST probe), before the user sends anything.
  await expect(page.getByText('Ollama blocked the extension (CORS)')).toBeVisible();
  await page.screenshot({ path: 'test-results/phase1-cors.png' });

  const [options] = await Promise.all([context.waitForEvent('page'), page.getByText('How to fix this →').click()]);
  await expect(options).toHaveURL(/#setup-cors$/);
  await expect(options.getByText(`OLLAMA_ORIGINS "chrome-extension://${extensionId}"`).first()).toBeVisible();
});

test('settings page: Test connection reports CORS instead of a false success', async ({ context, extensionId }) => {
  ollama.setStrictOrigins(true);
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/options/index.html`);
  await page.getByLabel('Base URL').fill(ollama.url);
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByRole('alert')).toContainText('Ollama blocked the extension (CORS)');
  await page.getByText('How to fix this →').click();
  await expect(page).toHaveURL(/#setup-cors$/);
});

test('unreachable server gives a clear message', async ({ context, extensionId, worker }) => {
  await worker.evaluate(() =>
    chrome.storage.local.set({ settings: { provider: { type: 'ollama', baseUrl: 'http://127.0.0.1:9', apiKey: '' } } }),
  );
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html`);
  await expect(page.getByText('Model server not reachable')).toBeVisible();
  await expect(page.getByText(/Is it running\?/)).toBeVisible();
});
