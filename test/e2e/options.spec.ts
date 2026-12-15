/** The settings page: side menu, panes, links into a pane, save bar. */
import { expect, test } from './extension';

test('side menu switches panes, keeps edits across them, and saves them together', async ({ context, worker, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/options/index.html`);
  const menu = page.getByRole('navigation', { name: 'Settings' });
  await expect(menu.getByRole('link')).toHaveCount(10);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Model server');
  for (const name of await menu.getByRole('link').allTextContents()) {
    await menu.getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name); // only one pane shows
    await expect(menu.locator('[aria-current=page]')).toHaveText(name);
  }
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Scheduled tasks');

  await menu.getByRole('link', { name: 'Behavior' }).click();
  await page.getByLabel('Max agent steps').fill('500');
  await page.getByLabel('Max agent tabs').fill('9999'); // over the maximum: corrected on blur
  await menu.getByRole('link', { name: 'Models' }).click();
  await expect(page.getByRole('combobox', { name: 'Context size' })).toHaveValue('auto');
  await page.getByRole('combobox', { name: 'Context size' }).selectOption('manual');
  const ctx = page.getByLabel('Context window');
  await ctx.fill('');
  await ctx.pressSequentially('8192'); // "8" alone is below the minimum and must not be rewritten
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(page.getByRole('status')).toHaveCount(0);
  const saved = await worker.evaluate(async () => ((await chrome.storage.local.get('settings')) as { settings: Record<string, unknown> }).settings);
  expect(saved).toMatchObject({ maxSteps: 500, maxAgentTabs: 2000, numCtx: 8192, numCtxAuto: false });
});

test('narrow windows get the menu as a row on top, without sideways scrolling of the page', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 420, height: 700 });
  for (const id of ['provider', 'models', 'setup', 'agent', 'sites', 'developer', 'shortcuts', 'recordings', 'schedules', 'data']) {
    await page.goto(`chrome-extension://${extensionId}/src/options/index.html#${id}`);
    await expect(page.locator(`[data-pane=${id}]`)).toBeVisible();
    await expect(page.locator('[aria-current=page]')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), id).toBeLessThanOrEqual(0);
  }
});

test('Your data: clearing shortcuts and scheduled tasks asks first, then deletes them', async ({ context, worker, extensionId }) => {
  await worker.evaluate(() =>
    chrome.storage.local.set({
      shortcuts: [{ id: 's', name: 'mine', prompt: 'x', createdAt: 1 }],
      schedules: [{ id: 't', name: 'Daily', prompt: 'x', url: '', repeat: 'daily', start: new Date().toISOString(), enabled: false }],
    }),
  );
  const stored = () => worker.evaluate(async () => Object.values(await chrome.storage.local.get(['shortcuts', 'schedules'])).map((l) => (l as unknown[]).length));
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/options/index.html#data`);
  page.once('dialog', (d) => void d.dismiss());
  await page.getByRole('button', { name: 'Clear shortcuts' }).click();
  expect(await stored()).toEqual([1, 1]);
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Clear shortcuts' }).click();
  await expect(page.getByText('All shortcuts deleted.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear scheduled tasks' }).click();
  await expect(page.getByText('All scheduled tasks deleted.')).toBeVisible();
  expect(await stored()).toEqual([0, 0]);
});
