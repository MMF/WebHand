/** Regression: "connect to test server" on JumpServer, whose asset tree was one unusable line. */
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

for (const [how, steps] of [
  ['by expanding folders', [
    { name: 'click', args: { ref: { $ref: 'clickable "SA \\(5\\)"' } } },
    { name: 'click', args: { ref: { $ref: 'clickable "TEST \\(2\\)"' } } },
  ]],
  ['through the search icon', [
    { name: 'click', args: { ref: { $ref: 'clickable "search icon"' } } },
    { name: 'type', args: { ref: { $ref: 'textbox' }, text: 'test' } },
  ]],
] as const) {
  test(`opens a server in a zTree ${how}`, async ({ context, worker, extensionId }) => {
    await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
    await useProvider(worker, ollama.url, 'fake-agent:8b');
    const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/ztree.html`);
    ollama.script([
      ...steps.map((call) => ({ calls: [call] })),
      { calls: [{ name: 'click', args: { ref: { $ref: 'clickable "SA-Test"' } } }] },
      { calls: [{ name: 'done', args: { summary: 'Opened SA-Test.' } }] },
    ]);
    const box = panel.getByRole('textbox', { name: 'Message' });
    await box.fill('connect to the test server');
    await box.press('Enter');
    await expect(page.locator('#out')).toHaveText('Connected to SA-Test', { timeout: 45_000 });
  });
}
