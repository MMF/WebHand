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

const SITE = '127.0.0.1';
const setMode = (worker: Worker, mode: 'ask' | 'auto' | 'blocked') => worker.evaluate((o) => chrome.storage.local.set({ sitePermissions: { [o.site]: o.mode } }), { site: SITE, mode });

/** Send a message without waiting for the reply (it may pause for approvals). */
async function start(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}
const idle = (panel: Page, timeout = 30_000) => expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout });
const card = (panel: Page, tool: string, nth = 0) => panel.locator(`[data-testid=tool-card][data-tool="${tool}"]`).nth(nth);
/** The content of the newest tool result the model was sent. */
const lastToolResult = () => {
  const msgs = ollama.requests.at(-1)?.messages ?? [];
  return msgs.filter((m) => m.role === 'tool' || (m.role === 'user' && m.content.startsWith('Result of '))).at(-1)?.content ?? '';
};
const done = (summary: string): ScriptStep => ({ calls: [{ name: 'done', args: { summary } }] });

async function setup(context: import('@playwright/test').BrowserContext, worker: Worker, extensionId: string, fixture: string, model = 'fake-agent:8b') {
  await useProvider(worker, ollama.url, model);
  return openPanelFor(context, worker, extensionId, `${fixtures.url}/${fixture}`);
}

test('benchmark: "open the Security folder" in a virtualized SPA list (find scrolls, click opens, verified, plan + result card)', async ({ context, worker, extensionId }) => {
  const { page, panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  await expect(page.getByRole('button', { name: 'Security', exact: true })).toHaveCount(0); // not rendered yet
  ollama.script([
    { calls: [{ name: 'update_plan', args: { steps: [{ title: 'Find the Security folder', status: 'in_progress' }, { title: 'Open it', status: 'pending' }] } }] },
    { calls: [{ name: 'find', args: { query: 'Security' } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Security"' } } }] },
    { calls: [{ name: 'update_plan', args: { steps: [{ title: 'Find the Security folder', status: 'done' }, { title: 'Open it', status: 'done' }] } }] },
    done('Opened the **Security** folder; its heading now reads Security.'),
  ]);
  await start(panel, 'open the Security folder');
  await idle(panel);

  // Initial outline did not include Security; find scrolled the virtualized grid to it.
  const firstUser = ollama.requests[0]!.messages.filter((m) => m.role === 'user').at(-1)!.content;
  expect(firstUser).not.toMatch(/button "Security"/);
  await expect(card(panel, 'find')).toHaveAttribute('data-status', 'done');

  // The click opened the folder (SPA: pushState + async load), and the result says so.
  await expect(page).toHaveURL(/id=%2FSecurity/);
  await expect(page.getByRole('heading', { name: 'Security' })).toBeVisible();
  await expect(card(panel, 'click')).toHaveAttribute('data-status', 'done');
  const clickResult = ollama.requests[3]!.messages.filter((m) => m.role === 'tool').at(-1)!.content;
  expect(clickResult).toMatch(/Navigated to .*id=%2FSecurity/);
  expect(clickResult).toContain('Access review.xlsx');

  // Opening never asks, even in the default "Ask before acting" mode.
  await expect(panel.getByTestId('approval')).toHaveCount(0);
  await expect(panel.getByTestId('site-mode')).toHaveValue('ask');
  await expect(panel.getByTestId('plan')).toContainText('2/2');
  await expect(panel.getByTestId('result-card')).toContainText('Opened the Security folder');
  // The agent's tab glow is gone after the task.
  expect(ollama.remaining()).toBe(0);
});

test('delete ALWAYS asks, even in "Act without asking"; target highlighted; deny leaves the page unchanged', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'checkbox "Select Apps"' } } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Delete"' } } }] },
    done('I did not delete Apps because you denied it.'),
  ]);
  await start(panel, 'delete the Apps folder');
  const approval = panel.getByTestId('approval');
  await expect(approval).toBeVisible({ timeout: 15_000 });
  await expect(approval).toContainText('Delete · approval needed');
  await expect(panel.getByTestId('approval-summary')).toContainText('Click button "Delete"');
  await expect(approval).toContainText('Sensitive actions always ask');
  await expect(page.locator('webhand-overlay')).toHaveCount(1); // target highlight
  await approval.getByRole('button', { name: 'Deny' }).click();
  await idle(panel);

  await expect(card(panel, 'click', 1)).toHaveAttribute('data-status', 'denied');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Apps', exact: true })).toBeVisible();
  const denied = ollama.requests.at(-1)!.messages.filter((m) => m.role === 'tool').at(-1)!.content;
  expect(denied).toMatch(/The user DENIED this action/);
  expect(denied).toMatch(/Do not retry it or work around it/);
});

test('approved delete covers its own confirmation dialog (no second prompt)', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'checkbox "Select Apps"' } } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Delete"' } } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Delete"', after: 'dialog "Delete Apps\\?"' } } }] },
    done('Deleted Apps.'),
  ]);
  await start(panel, 'delete the Apps folder');
  await panel.getByTestId('approval').getByRole('button', { name: 'Approve' }).click();
  await idle(panel);
  await expect(page.getByRole('status')).toHaveText('Deleted Apps');
  await expect(card(panel, 'click', 2)).toHaveAttribute('data-status', 'done');
  await expect(card(panel, 'click', 2).getByTestId('tool-note')).toContainText('Covered by your approval of');
  await expect(panel.getByTestId('approval')).toHaveCount(0);
});

test('share and move always ask; typing in the share dialog is covered, the real Send asks again (approve = one action); move denied', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'checkbox "Select Apps"' } } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Share"' } } }] },
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Add a name, group, or email"' }, text: 'x@example.com' } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Send"' } } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'checkbox "Select Apps"' } } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Move to"' } } }] },
    done('Shared Apps; the move was denied.'),
  ]);
  await start(panel, 'share Apps with x@example.com, then move it');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('Share · approval needed', { timeout: 15_000 });
  await approval.getByRole('button', { name: 'Approve' }).click();
  // Send is the share itself: a second, separate approval.
  await expect(panel.getByTestId('approval-summary')).toContainText('Click button "Send"', { timeout: 15_000 });
  await approval.getByRole('button', { name: 'Approve' }).click();
  await expect(approval).toContainText('Move · approval needed', { timeout: 15_000 });
  await expect(page.getByRole('status')).toHaveText('Shared Apps with x@example.com');
  await approval.getByRole('button', { name: 'Deny' }).click();
  await idle(panel);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status')).not.toContainText('Moved');
});

test('"Ask before acting" (default for new sites): typing asks; Approve covers one action; "Allow similar actions…" covers the rest', async ({ context, worker, extensionId }) => {
  const { page, panel } = await setup(context, worker, extensionId, 'forms.html');
  ollama.script([
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Full name"' }, text: 'Grace Hopper', clear: true } }] },
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Full name"' }, text: ' (Admiral)' } }] },
    done('Updated the name.'),
  ]);
  await start(panel, 'change my name to Grace Hopper');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('Change data · approval needed', { timeout: 15_000 });
  await expect(approval).toContainText('Approve covers this action only.');
  await approval.getByRole('button', { name: 'Allow similar actions on this site for this task' }).click();
  await idle(panel);
  await expect(page.getByLabel('Full name')).toHaveValue('Grace Hopper (Admiral)');
  await expect(card(panel, 'type', 1)).toHaveAttribute('data-status', 'done');
  expect(lastToolResult()).toBeTruthy();
});

test('password fields are never typed into: the agent asks the user instead', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'forms.html');
  ollama.script([{ calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Password"' }, text: 'hunter2' } }] }, { text: 'Please type your password yourself.' }]);
  await start(panel, 'log me in');
  await idle(panel);
  await expect(card(panel, 'type')).toHaveAttribute('data-status', 'error');
  await expect(page.getByLabel('Password')).toHaveValue('s3cret-value');
  expect(ollama.requests[1]!.messages.at(-1)!.content).toMatch(/never types passwords\. Ask the user to type it themselves/);
});

test('blocked site: page not read, tools refused', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'blocked');
  const { panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  await expect(panel.getByTestId('site-mode')).toHaveValue('blocked');
  ollama.script([{ calls: [{ name: 'read_page' }] }, { text: 'This site is blocked.' }]);
  await start(panel, 'what is on this page?');
  await idle(panel);
  expect(ollama.requests[0]!.messages.at(-1)!.content).toContain("is blocked in WebHand's site permissions");
  expect(ollama.requests[0]!.messages.at(-1)!.content).not.toContain('Apps');
  await expect(card(panel, 'read_page')).toHaveAttribute('data-status', 'error');
});

test('Stop mid-task: the log shows exactly what ran, what was stopped and what never ran', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  ollama.script([
    {
      calls: [
        { name: 'click', args: { ref: { $ref: 'button "Refresh view"' } } },
        { name: 'wait', args: { ms: 10000 } },
        { name: 'click', args: { ref: { $ref: 'button "New"' } } },
      ],
    },
  ]);
  await start(panel, 'do three things');
  await expect(card(panel, 'wait')).toHaveAttribute('data-status', 'running', { timeout: 15_000 });
  await panel.getByRole('button', { name: 'Stop' }).click();
  await idle(panel);
  await expect(card(panel, 'click', 0)).toHaveAttribute('data-status', 'done');
  await expect(card(panel, 'wait')).toHaveAttribute('data-status', 'stopped');
  await expect(card(panel, 'wait')).toContainText('Stopped while waiting.');
  await expect(card(panel, 'click', 1)).toHaveAttribute('data-status', 'skipped');
  await expect(card(panel, 'click', 1)).toContainText('Not run: stopped before this step.');
  expect(ollama.requests).toHaveLength(1); // no further model calls after Stop
});

test('verification + loop detection: a click that changes nothing says so, and a third identical try is blocked', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  const noop = { calls: [{ name: 'click', args: { ref: { $ref: 'button "Refresh view"' } } }] };
  ollama.script([noop, noop, noop, done('Gave up.')]);
  await start(panel, 'refresh the view');
  await idle(panel);
  expect(ollama.requests[1]!.messages.at(-1)!.content).toMatch(/^NO VISIBLE CHANGE/);
  expect(ollama.requests[1]!.messages.at(-1)!.content).toMatch(/Do not repeat the same action/);
  await expect(card(panel, 'click', 2)).toHaveAttribute('data-status', 'error');
  expect(ollama.requests[3]!.messages.at(-1)!.content).toMatch(/Loop detected: click\(ref=\d+\) has already run 2 times in a row without changing the page\. It was NOT run again/);
});

test('JSON fallback for models without tool calling: tolerant parse, one retry on a broken call, JSON hidden from the chat', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'sharepoint.html', 'fake-notools:8b');
  ollama.script([
    { text: 'Opening it.\n```json\n{"tool": "click", "args": {"ref": \n```' },
    { text: "Opening it.\n```json\n{tool: 'click', args: {ref: {{ref:button \"Apps\"}},},}\n```" },
    { text: '```json\n{"tool": "done", "args": {"summary": "Opened the Apps folder.", "actions_claimed": [{"type": "open_page"}]}}\n```' },
  ]);
  await start(panel, 'open Apps');
  await idle(panel);
  expect(ollama.requests[0]!.tools).toBeUndefined();
  expect(ollama.requests[0]!.messages[0]!.content).toContain('## How to call tools');
  expect(ollama.requests[1]!.messages.at(-1)!.content).toMatch(/Your tool call could not be used: Invalid JSON/);
  await expect(page.getByRole('heading', { name: 'Apps' })).toBeVisible();
  expect(ollama.requests[2]!.messages.at(-1)!.content).toMatch(/^Result of click:\nNavigated to/);
  await expect(panel.getByTestId('result-card')).toContainText('Opened the Apps folder.');
  await expect(panel.getByTestId('message-list')).not.toContainText('"tool"');
});

test('JavaScript dialogs never freeze the loop: reported and handled; the approved click covers its own confirm()', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'tools.html');
  page.on('dialog', () => {}); // keep Playwright from auto-dismissing; the extension answers
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Discard draft"' } } }] },
    { calls: [{ name: 'handle_dialog', args: { action: 'accept' } }] },
    { calls: [{ name: 'click', args: { ref: { $ref: 'button "Rename board"' } } }] },
    { calls: [{ name: 'handle_dialog', args: { action: 'accept', text: 'Sprint 9' } }] },
    done('Discarded the draft and renamed the board.'),
  ]);
  await start(panel, 'discard the draft and rename the board to Sprint 9');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('Delete · approval needed', { timeout: 15_000 });
  await expect(panel.getByTestId('approval-summary')).toContainText('Click button "Discard draft"');
  await approval.getByRole('button', { name: 'Approve' }).click();
  await idle(panel);
  expect(ollama.requests[1]!.messages.at(-1)!.content).toMatch(/A JavaScript confirm dialog is open: "Discard this draft\?"/);
  await expect(card(panel, 'handle_dialog', 0)).toHaveAttribute('data-status', 'done');
  await expect(card(panel, 'handle_dialog', 0).getByTestId('tool-note')).toContainText('Covered by your approval of');
  await expect(page.locator('#dialog-status')).toHaveText('Board renamed to Sprint 9');
  expect(ollama.requests[4]!.messages.at(-1)!.content).toContain('Accepted the prompt dialog "New board name" with "Sprint 9".');
});

test('upload_file: the user picks the file in the panel, it lands in the page input', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'tools.html');
  ollama.script([{ calls: [{ name: 'upload_file', args: { ref: { $ref: 'button "Attachment"' }, file: 'your CV' } }] }, done('Uploaded your CV.')]);
  await start(panel, 'attach my CV');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('Upload a file · approval needed', { timeout: 15_000 });
  await expect(approval.getByRole('button', { name: 'Upload', exact: true })).toBeDisabled();
  await approval.getByLabel('File to upload').setInputFiles({ name: 'cv.txt', mimeType: 'text/plain', buffer: Buffer.from('hello upload') });
  await approval.getByRole('button', { name: 'Upload', exact: true }).click();
  await idle(panel);
  await expect(page.locator('#upload-status')).toHaveText('Uploaded cv.txt (12 bytes): hello upload');
});

test('ask_user pauses with buttons; the answer goes back to the model', async ({ context, worker, extensionId }) => {
  const { panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  ollama.script([{ calls: [{ name: 'ask_user', args: { question: 'Which folder should I open?', options: ['Security', 'Archive'] } }] }, done('Noted.')]);
  await start(panel, 'open the folder');
  const q = panel.getByTestId('question');
  await expect(q).toContainText('Which folder should I open?', { timeout: 15_000 });
  await q.getByRole('button', { name: 'Archive' }).click();
  await idle(panel);
  expect(ollama.requests[1]!.messages.at(-1)!.content).toBe('The user answered: Archive');
  await expect(card(panel, 'ask_user')).toContainText('You answered: Archive');
});

test('drag (HTML5 drag and drop via CDP) and zoom (region image to the vision model)', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'tools.html');
  ollama.script([
    { calls: [{ name: 'drag', args: { from_ref: { $ref: '\\w+ "Task A" draggable' }, to_ref: { $ref: 'list "Done"' } } }] },
    { calls: [{ name: 'zoom', args: { x: 0, y: 0, width: 300, height: 80 } }] },
    done('Moved Task A to Done.'),
  ]);
  await start(panel, 'move Task A to Done');
  await idle(panel);
  await expect(page.locator('#board-status')).toHaveText('Task A moved to Done');
  const zoomMsg = ollama.requests[2]!.messages.at(-1)!;
  expect(zoomMsg.content).toMatch(/Zoomed image of region 0,0 300×80/);
  expect(zoomMsg.images).toHaveLength(1);
  await expect(card(panel, 'zoom').locator('img').first()).toBeVisible();
});

test('📌 pinned tab: the agent stays on it after the user switches tabs; footer shows its title', async ({ context, worker, extensionId }) => {
  const { page, panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  await panel.getByRole('button', { name: 'Pin this tab' }).click();
  await expect(panel.getByTestId('tab-chip')).toContainText('Pinned tab: My files - OneDrive');
  const other = await context.newPage();
  await other.goto(`${fixtures.url}/article.html`);
  await worker.evaluate(async (u) => {
    const [t] = await chrome.tabs.query({ url: u });
    await chrome.tabs.update(t!.id!, { active: true });
  }, other.url());
  await expect(panel.getByTestId('tab-chip')).toContainText('Pinned tab: My files - OneDrive');
  ollama.script([{ text: 'Here is what I see.' }]);
  await start(panel, 'what is on this page?');
  await idle(panel);
  expect(ollama.requests[0]!.messages.at(-1)!.content).toContain(`${fixtures.url}/sharepoint.html`);
  void page;
});

test('thinking level is remembered per model; High shows a hint for action tasks', async ({ context, worker, extensionId }) => {
  const { panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  const think = panel.getByRole('combobox', { name: 'Thinking level' });
  await expect(think).toHaveValue('low');
  await think.selectOption('high');
  await panel.getByRole('textbox', { name: 'Message' }).fill('open the Security folder');
  await expect(panel.getByTestId('think-hint')).toHaveText('High is slow for multi-step actions; Low recommended.');
  await panel.getByRole('textbox', { name: 'Message' }).fill('what is this page about?');
  await expect(panel.getByTestId('think-hint')).toHaveCount(0);
  await panel.reload();
  await expect(panel.getByRole('combobox', { name: 'Thinking level' })).toHaveValue('high');
});

test('no horizontal scrolling: long lines wrap in the expanded page context; site chip changes mode in one click', async ({ context, worker, extensionId }) => {
  const { page, panel } = await setup(context, worker, extensionId, 'tools.html');
  ollama.script([{ text: 'ok' }]);
  await start(panel, 'what is the tracking token?');
  await idle(panel);
  const chip = panel.getByTestId('context-chip');
  await chip.locator('summary').click();
  await expect(panel.getByTestId('context-outline')).toContainText('ZXCVBNM');
  const list = panel.getByTestId('message-list');
  const [sw, cw] = await list.evaluate((el) => [el.scrollWidth, el.clientWidth]);
  expect(sw).toBeLessThanOrEqual(cw);
  const outline = panel.getByTestId('context-outline');
  const [osw, ocw] = await outline.evaluate((el) => [el.scrollWidth, el.clientWidth]);
  expect(osw).toBeLessThanOrEqual(ocw);

  await expect(panel.getByTestId('site-mode')).toHaveValue('ask');
  await panel.getByTestId('site-mode').selectOption('auto');
  await expect(panel.getByTestId('site-mode')).toHaveValue('auto');
  // It applies, but the list in settings holds only what the user adds there.
  const saved = () => worker.evaluate(async () => (await chrome.storage.local.get('sitePermissions')).sitePermissions ?? {});
  expect(await saved()).toEqual({});
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html#sites`);
  await options.getByLabel('Site', { exact: true }).fill(SITE);
  await options.getByLabel('Mode for new site').selectOption('blocked');
  await options.getByRole('button', { name: 'Add', exact: true }).click();
  await page.bringToFront();
  await expect(panel.getByTestId('site-mode')).toHaveValue('blocked'); // the list wins over the earlier pick
  await panel.getByTestId('site-mode').selectOption('ask'); // and a listed site is changed in place
  await expect(options.getByLabel(`Mode for ${SITE}`)).toHaveValue('ask');
  expect(await saved()).toEqual({ [SITE]: 'ask' });
});

test('resume: a task cut off by a service-worker restart can be resumed from the panel', async ({ context, worker, extensionId }) => {
  await setMode(worker, 'auto');
  const { page, panel } = await setup(context, worker, extensionId, 'sharepoint.html');
  ollama.script([
    { calls: [{ name: 'click', args: { ref: { $ref: 'checkbox "Select Apps"' } } }] },
    { text: 'never delivered', delayMs: 8000 },
    done('Resumed and finished.'),
  ]);
  await start(panel, 'select Apps');
  await expect(card(panel, 'click')).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect.poll(() => ollama.requests.length).toBe(2); // the slow second step is in flight
  // Kill the extension's service worker, as Chrome does when it suspends it.
  const cdp = await context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await expect(panel.getByTestId('interrupted')).toContainText('select Apps', { timeout: 20_000 });
  await panel.getByTestId('interrupted').getByRole('button', { name: 'Resume' }).click();
  await idle(panel);
  await expect(panel.getByTestId('result-card')).toContainText('Resumed and finished.');
  expect(ollama.requests.at(-1)!.messages.some((m) => m.content.includes('WebHand was interrupted'))).toBe(true);
});
