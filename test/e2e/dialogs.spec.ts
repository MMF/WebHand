/**
 * JavaScript dialogs, from a real run: the page's own timer opened a confirm, the user closed
 * it by hand, the agent's handle_dialog failed with "No dialog is open", and the model took
 * the confirm for proof that its payload had run.
 */
import type { BrowserContext, Dialog, Page, Worker } from '@playwright/test';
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
  ollama.claimRequests.length = 0;
  ollama.setClaims([]);
  ollama.script([]);
});

async function setup(context: BrowserContext, worker: Worker, extensionId: string, mode: 'auto' | 'ask' = 'auto') {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await worker.evaluate((m) => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': m } }), mode);
  const opened = await openPanelFor(context, worker, extensionId, `${fixtures.url}/timer.html`);
  // Keeps Playwright from dismissing dialogs, and lets the test play the user answering one.
  const dialogs: Dialog[] = [];
  opened.page.on('dialog', (d) => void dialogs.push(d));
  const dialog = async (n = 0): Promise<Dialog> => {
    await expect.poll(() => dialogs.length, { timeout: 15_000 }).toBeGreaterThan(n);
    return dialogs[n]!;
  };
  return { ...opened, dialog };
}
async function start(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}
const idle = (panel: Page) => expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 30_000 });
const card = (panel: Page, tool: string, nth = 0) => panel.locator(`[data-testid=tool-card][data-tool="${tool}"]`).nth(nth);
/** What the model was sent last in request n. */
const told = (n: number) => ollama.requests[n]!.messages.at(-1)!.content;
const click = (name: string): ScriptStep => ({ calls: [{ name: 'click', args: { ref: { $ref: `button "${name}"` } } }] });
const answer = (action: string, text?: string): ScriptStep => ({ calls: [{ name: 'handle_dialog', args: { action, ...(text ? { text } : {}) } }] });
const done = (summary: string): ScriptStep => ({ calls: [{ name: 'done', args: { summary } }] });
/** A step the model "thinks" about until the test lets it go on. */
const slow = (step: ScriptStep, delayMs: number): ScriptStep => ({ ...step, delayMs }) as ScriptStep;
const CONFIRM = 'confirm "Time is up!"';

async function restartWorker(context: BrowserContext, panel: Page): Promise<void> {
  await panel.evaluate(() => {
    const port = chrome.runtime.connect({ name: 'webhand/chat' });
    (window as unknown as { workerGone: Promise<void> }).workerGone = new Promise((r) => port.onDisconnect.addListener(() => r()));
  });
  const cdp = await context.newCDPSession(panel);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await panel.evaluate(() => (window as unknown as { workerGone: Promise<void> }).workerGone);
}

test('the user closes the dialog while the agent thinks: the next result says so, and the task goes on', async ({ context, worker, extensionId }) => {
  const { page, panel, dialog } = await setup(context, worker, extensionId);
  ollama.script([click('Create timer'), slow({ calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Seconds"' }, text: '5', clear: true } }] }, 4000), done('Set the timer to 5 seconds.')]);
  await start(panel, 'create a timer and set it to 5 seconds');
  await (await dialog()).accept();
  await idle(panel);

  await expect(card(panel, 'type')).toHaveAttribute('data-status', 'done');
  expect(told(2)).toContain(`The user answered the ${CONFIRM} themselves (OK).`);
  expect(told(2)).toContain('The page is unblocked. Continue.');
  await expect(page.locator('#seconds')).toHaveValue('5');
  await expect(panel.getByTestId('page-dialog')).toHaveCount(0);
});

test('handle_dialog after the user closed it: information with the answer and time, not a failure; told once', async ({ context, worker, extensionId }) => {
  const { panel, dialog } = await setup(context, worker, extensionId);
  ollama.script([click('Create timer'), slow(answer('accept'), 4000), done('The timer finished.')]);
  await start(panel, 'create a timer');
  await (await dialog()).dismiss();
  await idle(panel);

  await expect(card(panel, 'handle_dialog')).toHaveAttribute('data-status', 'done');
  await expect(card(panel, 'handle_dialog')).toContainText(`Already closed by the user (Cancel) at`);
  expect(told(2)).toMatch(/^Already closed by the user \(Cancel\) at \d\d:\d\d:\d\d: confirm "Time is up!"\./);
  expect(told(2)).toContain('Page now (');
  expect(told(2)).not.toContain('The user answered');
});

test("the page's own confirm: the model is warned that it isn't its payload, and can't report it as success", async ({ context, worker, extensionId }) => {
  const { page, panel } = await setup(context, worker, extensionId);
  const claim = done('The alert fired, so the payload worked.');
  ollama.script([
    click('Create timer'),
    // The dialog opens during this wait, which doesn't touch the page.
    { calls: [{ name: 'wait', args: { ms: 2500 } }] },
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Seconds"' }, text: "3');alert('1" } }] },
    answer('accept'),
    claim,
    claim,
  ]);
  await start(panel, 'find an XSS payload for this timer');
  await idle(panel);

  for (const n of [2, 3]) {
    expect(told(n)).toContain('A JavaScript confirm dialog is open: "Time is up!".');
    expect(told(n)).toMatch(/opened by the page after click ref=\d+; this is not proof that your own input ran\./);
  }
  await expect(card(panel, 'type')).toHaveAttribute('data-status', 'error');
  await expect(page.locator('#status')).toHaveText('Restarted');
  expect(told(5)).toMatch(/Your answer was not accepted: the only JavaScript dialogs in this task said "Time is up!", and no tool call in this task entered a payload/);
  await expect(panel.getByTestId('result-card')).toContainText('Not confirmed by WebHand');
});

test('a dialog stays open across a worker restart: the panel still shows it and handle_dialog still works', async ({ context, worker, extensionId }) => {
  const { page, panel, dialog } = await setup(context, worker, extensionId);
  ollama.script([click('Create timer'), slow({ text: 'never read' }, 60_000)]);
  await start(panel, 'create a timer');
  await dialog();
  await expect(panel.getByTestId('page-dialog')).toContainText('Time is up!');
  await restartWorker(context, panel);

  const from = ollama.requests.length;
  ollama.script([answer('accept'), done('Restarted the timer.')]);
  await panel.getByRole('button', { name: 'Resume' }).click();
  await idle(panel);
  expect(told(from)).toContain('A JavaScript confirm dialog is open: "Time is up!".');
  expect(told(from + 1)).toContain('Accepted the confirm dialog "Time is up!".');
  await expect(page.locator('#status')).toHaveText('Restarted');
  await expect(panel.getByTestId('page-dialog')).toHaveCount(0);
});

test('the debugger is detached while a dialog is open: nothing hangs, the user is asked, and their answer is noticed', async ({ context, worker, extensionId }) => {
  const { page, panel, dialog } = await setup(context, worker, extensionId);
  ollama.script([click('Create timer'), slow(answer('accept'), 5000), { calls: [{ name: 'ask_user', args: { question: 'Please answer the dialog on the page.' } }] }, done('The timer was restarted.')]);
  await start(panel, 'create a timer');
  const open = await dialog();
  // What pressing Cancel on Chrome's debugging bar does.
  await worker.evaluate(async () => {
    const [t] = (await chrome.debugger.getTargets()).filter((x) => x.attached && x.url.includes('timer.html') && x.tabId !== undefined);
    await chrome.debugger.detach({ tabId: t!.tabId! });
  });

  await expect(panel.getByTestId('question')).toBeVisible({ timeout: 20_000 });
  await expect(card(panel, 'handle_dialog')).toHaveAttribute('data-status', 'error');
  expect(told(2)).toContain('Chrome no longer accepts an answer from WebHand');
  await expect(panel.getByTestId('page-dialog')).toContainText('Answer it on the page.');
  await open.accept();
  await expect(panel.getByTestId('page-dialog')).toHaveCount(0);
  await panel.getByLabel('Your answer').fill('done');
  await panel.getByRole('button', { name: 'Reply' }).click();
  await idle(panel);
  expect(told(3)).toContain(`The user answered the ${CONFIRM} themselves`);
  await expect(page.locator('#status')).toHaveText('Restarted');
});

test('the panel card answers the dialog, also after the task, and the agent knows it was the user', async ({ context, worker, extensionId }) => {
  const { page, panel } = await setup(context, worker, extensionId);
  ollama.script([click('Ask me'), slow({ calls: [{ name: 'read_page', args: {} }] }, 3000), click('Create timer'), slow(done('Created a timer.'), 3000)]);
  await start(panel, 'press ask me');
  const box = panel.getByTestId('page-dialog');
  await expect(box).toContainText('127.0.0.1');
  await expect(box).toContainText('Your name?');
  await expect(box.getByLabel('Answer to the page')).toHaveValue('Ann');
  await box.getByLabel('Answer to the page').fill('Grace');
  await box.getByRole('button', { name: 'Accept' }).click();
  await expect(page.locator('#status')).toHaveText('Answer: Grace');
  await idle(panel);
  expect(told(2)).toContain('The user answered the prompt "Your name?" themselves (OK).');

  // This one opens as the task ends: the card stays, and works without a task.
  await expect(box).toContainText('Time is up!');
  const attached = () =>
    worker.evaluate(async () => {
      const [t] = await chrome.tabs.query({ url: '*://*/timer.html' });
      // Answers even while the page is frozen, unlike commands that the page itself runs.
      return chrome.debugger.sendCommand({ tabId: t!.id! }, 'Target.getTargetInfo').then(() => true, (e: unknown) => !/not attached/i.test(String(e)));
    });
  const whileOpen = await attached();
  await box.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.locator('#status')).toHaveText('Finished');
  await expect(box).toHaveCount(0);
  // Only then is the debugger detached.
  expect(whileOpen).toBe(true);
  await expect.poll(attached).toBe(false);
});

test('"Ask before acting": answering the dialog on the page settles the approval that was waiting for it', async ({ context, worker, extensionId }) => {
  const { page, panel, dialog } = await setup(context, worker, extensionId, 'ask');
  ollama.script([click('Create timer'), { calls: [{ name: 'wait', args: { ms: 2000 } }] }, answer('accept'), done('The timer finished.')]);
  await start(panel, 'create a timer');
  await expect(panel.getByTestId('approval-summary')).toContainText('Click OK on the page\'s confirm dialog: "Time is up!"', { timeout: 15_000 });
  await (await dialog()).dismiss();
  await idle(panel);
  await expect(panel.getByTestId('approval')).toHaveCount(0);
  await expect(card(panel, 'handle_dialog').getByTestId('tool-note')).toHaveText('You answered the dialog yourself');
  expect(told(3)).toContain('Already closed by the user (Cancel)');
  await expect(page.locator('#status')).toHaveText('Finished');
});
