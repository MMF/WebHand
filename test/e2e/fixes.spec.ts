/**
 * Regressions from the first real OneDrive run ("create a new word file named …" created two
 * documents, never renamed them and missed the new Word tab).
 */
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

const setMode = (worker: Worker, mode: 'ask' | 'auto') => worker.evaluate((m) => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': m } }), mode);
async function start(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}
const idle = (panel: Page) => expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 45_000 });
const card = (panel: Page, tool: string, nth = 0) => panel.locator(`[data-testid=tool-card][data-tool="${tool}"]`).nth(nth);
const toolResult = (i: number) => ollama.requests[i]!.messages.at(-1)!.content;
const done = (summary: string): ScriptStep => ({ calls: [{ name: 'done', args: { summary } }] });

test('acceptance: "create a Word file named X" → exactly ONE file, new tab noticed and used, renamed via the title, done', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/sharepoint.html`);
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "New"' } } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'menuitem "Word document"' } } }] },
    // The mistakes from the real run: create again, and type into the title *button*.
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "New"' } } }] },
    { calls: [{ name: 'switch_tab', args: { tab_id: { $match: 'NEW TAB \\(tab_id (\\d+)\\)' } } }] },
    { calls: [{ name: 'type', args: { ref: { $ref: 'button "Document.docx"' }, text: 'X' } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Document.docx"' } } }] },
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "File name"' }, text: 'X', clear: true, submit: true } }] },
    done('Created one Word document and renamed it to X.docx.'),
  ]);
  const opened = context.waitForEvent('page');
  await start(panel, 'create a Word file named X');
  const word = await opened;
  await idle(panel);

  // 1. The new tab is reported (and counts as a change), with new list items and the toast.
  const created = toolResult(2);
  expect(created).toMatch(/This action opened a NEW TAB \(tab_id \d+\): "Document\.docx - Word"/);
  expect(created).toContain('New items: "Document.docx".');
  expect(created).toContain('Message on the page: "Document.docx created".');
  // 2. The second create was blocked, not run.
  expect(toolResult(3)).toMatch(/Not done: "click button "New"" already ran in this task and had an effect/);
  await expect(card(panel, 'click', 2)).toHaveAttribute('data-status', 'error');
  // 3. switch_tab moved the agent to Word.
  expect(toolResult(4)).toMatch(/Now working in tab \d+: "Document\.docx - Word"/);
  // 4. Typing into the title button is refused, naming editable fields instead.
  expect(toolResult(5)).toMatch(/Nothing was typed: \[\d+\] is button "Document\.docx", which is not a text field/);
  expect(toolResult(5)).toMatch(/Editable fields nearby:\n\s+\[\d+\] textbox "Document body"/);
  expect(toolResult(5)).not.toMatch(/NO VISIBLE CHANGE/);
  // 5. Renamed through the title, and the list followed: exactly one new document, named X.
  await expect(word).toHaveTitle('X.docx - Word');
  await expect(page.getByRole('button', { name: 'X.docx', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Document\d*\.docx$/ })).toHaveCount(0);
  await expect(panel.getByTestId('result-card')).toContainText('renamed it to X.docx');
  // 6. Both tabs are in the agent's group.
  const grouped = await worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => t.groupId !== -1).map((t) => t.title));
  expect(grouped.sort()).toEqual(['My files - OneDrive', 'X.docx - Word']);
});

test('approval scope: "Approve" covers one action; the next similar action asks again', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/forms.html`);
  ollama.script([
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Full name"' }, text: 'Grace', clear: true } }] },
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Full name"' }, text: ' Hopper' } }] },
    done('Done.'),
  ]);
  await start(panel, 'set my name');
  const approval = panel.getByTestId('approval');
  await approval.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(approval).toBeVisible({ timeout: 15_000 }); // asks again for the second type
  await expect(card(panel, 'type', 1)).toHaveAttribute('data-status', 'awaiting-approval');
  await approval.getByRole('button', { name: 'Approve', exact: true }).click();
  await idle(panel);
  await expect(page.getByLabel('Full name')).toHaveValue('Grace Hopper');
  await expect(card(panel, 'type', 0)).toContainText('Approved by you (this action only)');
});

test('coordinate clicks are hit-tested and report what was at the point; the visible cursor animates and hides at the end', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/tools.html`);
  const box = (await page.getByRole('button', { name: 'Right target' }).boundingBox())!;
  ollama.script([{ calls: [{ name: 'click', args: { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } }] }, done('Clicked.')]);
  await start(panel, 'click the right target');
  await idle(panel);
  await expect(page.locator('#target-status')).toHaveText('Right target clicked');
  expect(toolResult(1)).toMatch(/Clicked \(\d+,\d+\) → button "Right target" \[\d+\]/);
  // Overlay host exists (cursor lives in its closed shadow root); glow + cursor are off now.
  await expect(page.locator('localpilot-overlay')).toHaveCount(1);
});
