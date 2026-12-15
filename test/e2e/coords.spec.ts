/**
 * Screenshot coordinates on a Retina-like display: DPR 2, real window (no viewport
 * emulation), screenshots downscaled to 640 px. x/y the model reads off the image must hit
 * the right element.
 */
import { startFakeOllama, type FakeOllama } from './fake-ollama';
import { startFixtures } from './fixtures-server';
import { expect, openPanelFor, test, useProvider } from './extension';

test.use({ launchArgs: ['--force-device-scale-factor=2', '--window-size=1200,800'], realViewport: true });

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

test('DPR 2 + downscaled screenshot: image pixels map to the right CSS element', async ({ context, worker, extensionId }) => {
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
  await useProvider(worker, ollama.url, 'fake-agent:8b', { screenshotMaxWidth: 640 });
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/tools.html`);
  expect(await page.evaluate(() => devicePixelRatio)).toBe(2);
  const cssWidth = await page.evaluate(() => innerWidth);
  const left = (await page.getByRole('button', { name: 'Left target' }).boundingBox())!;

  ollama.script([
    { calls: [{ name: 'screenshot' }] },
    {
      // Read the image size from the screenshot result, and click the Left target's centre
      // in *image* pixels, as a vision model would.
      dynamic: (messages) => {
        const note = messages.map((m) => m.content).join('\n');
        const [, w] = /pixels in this (\d+)×(\d+) image/.exec(note) ?? [];
        const k = Number(w) / cssWidth;
        return { calls: [{ name: 'click', args: { x: Math.round((left.x + left.width / 2) * k), y: Math.round((left.y + left.height / 2) * k) } }] };
      },
    },
    { calls: [{ name: 'done', args: { summary: 'Clicked the left target.' } }] },
  ]);
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('click the left target');
  await box.press('Enter');
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
  const shotNote = ollama.requests[1]!.messages.at(-1)!.content;
  expect(shotNote).toMatch(/pixels in this 640×\d+ image/); // downscaled from 2× capture
  await expect(page.locator('#target-status')).toHaveText('Left target clicked');
  expect(ollama.requests[2]!.messages.at(-1)!.content).toMatch(/→ button "Left target"/);
});
