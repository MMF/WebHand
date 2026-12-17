/**
 * Plain http:// pages (routers, intranets) are not secure contexts, so APIs like
 * crypto.randomUUID are missing there. 127.0.0.1 counts as secure: use another host name.
 */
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

test.use({ launchArgs: ['--host-resolver-rules=MAP intranet.example 127.0.0.1'] });

test('reads and clicks on a plain http:// page', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { 'intranet.example': 'auto' } }));
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url.replace('127.0.0.1', 'intranet.example')}/demo-drive.html`);
  expect(await page.evaluate(() => isSecureContext)).toBe(false);
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Finance"' } } }] },
    { calls: [{ name: 'done', args: { summary: 'Opened the folder.' } }] },
  ]);
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('Open the Finance folder');
  await box.press('Enter');
  await expect(page.getByRole('heading', { name: 'Finance' })).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByText('Opened the folder.')).toBeVisible();
});
