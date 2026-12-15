/**
 * Tab ownership, from a real run: a research task left ~25 tabs open, and the next task
 * ("close all tabs that you have opened except original one") listed one tab and claimed
 * they were all closed.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { startFakeOllama, type FakeOllama, type ScriptStep } from './fake-ollama';
import { startFixtures } from './fixtures-server';
import { expect, launchExtension, openPanelFor, openPanelOn, test, useProvider } from './extension';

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

async function run(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
  await expect(panel.getByRole('button', { name: 'Stop' })).toBeVisible();
  await idle(panel);
}
const idle = (panel: Page) => expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 45_000 });
const last = () => ollama.requests.at(-1)!.messages.at(-1)!.content;
const done = (summary: string): ScriptStep => ({ calls: [{ name: 'done', args: { summary } }] });
const open = (n: number, extra: Record<string, boolean> = {}): ScriptStep => ({ calls: [{ name: 'tabs_create', args: { url: `${fixtures.url}/article.html?n=${n}`, ...extra } }] });
const agentPages = (context: BrowserContext) => context.pages().filter((p) => p.url().includes('article.html?n='));
const card = (panel: Page, tool: string, nth = 0) => panel.locator(`[data-testid=tool-card][data-tool="${tool}"]`).nth(nth);

async function setup(context: BrowserContext, worker: Worker, extensionId: string, settings: Record<string, unknown> = {}) {
  await useProvider(worker, ollama.url, 'fake-agent:8b', settings);
  const other = await context.newPage();
  await other.goto(`${fixtures.url}/tools.html`);
  return { other, ...(await openPanelFor(context, worker, extensionId, `${fixtures.url}/sharepoint.html`)) };
}

/** Stop the service worker, as Chrome does when it is idle. The next message starts a new one. */
async function restartWorker(context: BrowserContext, panel: Page): Promise<void> {
  // A port to the worker drops only when that worker is gone: proof that it really stopped.
  await panel.evaluate(() => {
    const port = chrome.runtime.connect({ name: 'webhand/chat' });
    (window as unknown as { workerGone: Promise<void> }).workerGone = new Promise((r) => port.onDisconnect.addListener(() => r()));
  });
  const cdp = await context.newCDPSession(panel);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await panel.evaluate(() => (window as unknown as { workerGone: Promise<void> }).workerGone);
}

test('acceptance: task A opens 5 tabs; the worker restarts; task B closes exactly those 5 and keeps the original and my other tabs', async ({ context, worker, extensionId }) => {
  const { other, page, panel } = await setup(context, worker, extensionId);
  ollama.script([open(1), open(2), open(3), open(4), open(5), done('Read five articles.')]);
  await run(panel, 'research five articles');
  expect(agentPages(context)).toHaveLength(5);

  // A tab of mine that I put in the group myself.
  const created = context.waitForEvent('page');
  await panel.evaluate(async (url) => {
    const [g] = await chrome.tabGroups.query({ title: 'WebHand' });
    const t = await chrome.tabs.create({ windowId: g!.windowId, url });
    await chrome.tabs.group({ groupId: g!.id, tabIds: [t.id!] });
  }, `${fixtures.url}/forms.html`);
  const mine = await created;
  await agentPages(context)[0]!.bringToFront(); // task B starts on a tab WebHand opened

  await restartWorker(context, panel);
  ollama.script([
    { calls: [{ name: 'tabs_list' }] },
    { calls: [{ name: 'tabs_close_all_opened' }] },
    { calls: [{ name: 'tabs_list' }] },
    done('Closed all 5 tabs I opened. Your own tabs are still open.'),
  ]);
  const from = ollama.requests.length;
  await run(panel, 'close all tabs that you have opened except original one');

  const result = (i: number) => ollama.requests[from + i]!.messages.at(-1)!.content;
  expect(result(1)).toContain('7 tabs, 5 opened by you');
  expect(result(1).match(/opened by you in an earlier task: "research five articles"/g)).toHaveLength(5);
  expect(result(1)).toMatch(/"My files - OneDrive" \S+ \(the user's own tab \(original\)\)/);
  expect(result(1)).toMatch(/forms\.html \(in the WebHand group, no record of who opened it\)/);
  expect(result(2)).toMatch(/^Closed 5 tabs:/);
  expect(result(2)).toMatch(/no record of who opened them:\n.*forms\.html/);
  expect(result(3)).toContain('2 tabs, 0 opened by you');
  expect(result(3)).toMatch(/→ tab_id \d+: "My files - OneDrive"/);
  expect(agentPages(context)).toHaveLength(0);
  for (const p of [page, other, mine]) expect(p.isClosed()).toBe(false);
  await expect(panel.getByTestId('result-card').last()).not.toContainText('Not confirmed');
});

test('a false "already closed" is sent back, investigated and put right; if the model insists, the user is warned', async ({ context, worker, extensionId }) => {
  const { panel } = await setup(context, worker, extensionId);
  const lie = 'All the tabs I opened have already been closed ✅';
  ollama.script([open(1), open(2), done('Read two articles.')]);
  await run(panel, 'research two articles');

  ollama.script([{ text: lie }, { text: lie }]);
  await run(panel, 'close the tabs you opened');
  expect(last()).toMatch(/not accepted: no tool call in this task closed a tab, and 2 tabs are still open/);
  await expect(panel.getByTestId('assistant-message').last()).toContainText('Not confirmed by WebHand: no tool call in this task closed a tab, and 2 tabs are still open');
  expect(agentPages(context)).toHaveLength(2);

  // The same through done: refused, then fixed with the tool.
  ollama.script([done(lie), { calls: [{ name: 'tabs_close_all_opened' }] }, done('Closed the 2 tabs I had opened.')]);
  await run(panel, 'close the tabs you opened');
  await expect(card(panel, 'done')).toHaveAttribute('data-status', 'error');
  await expect(panel.getByTestId('result-card').last()).toContainText('Closed the 2 tabs I had opened.');
  await expect(panel.getByTestId('result-card').last()).not.toContainText('Not confirmed');
  expect(agentPages(context)).toHaveLength(0);
});

test('a false claim in Arabic is caught too, as plain text and through done', async ({ context, worker, extensionId }) => {
  const { panel } = await setup(context, worker, extensionId);
  const lie = 'أغلقت جميع التبويبات';
  ollama.script([open(1), open(2), done('Read two articles.')]);
  await run(panel, 'research two articles');

  // Plain text: the follow-up lists the action, the tool log doesn't have it.
  ollama.claimRequests.length = 0;
  ollama.setClaims([{ type: 'close_tabs' }]);
  ollama.script([{ text: lie }, { text: lie }]);
  await run(panel, 'أغلق التبويبات التي فتحتها');
  expect(ollama.claimRequests[0]!.messages.at(-1)!.content).toContain(lie);
  expect(last()).toMatch(/not accepted: no tool call in this task closed a tab, and 2 tabs are still open/);
  await expect(panel.getByTestId('assistant-message').last()).toContainText('Not confirmed by WebHand: no tool call in this task closed a tab');

  // done with the claim listed, and done that lists nothing while its summary claims it.
  const said = (actions_claimed: { type: string }[]): ScriptStep => ({ calls: [{ name: 'done', args: { summary: lie, actions_claimed } }] });
  ollama.claimRequests.length = 0;
  ollama.script([said([{ type: 'close_tabs' }]), said([])]);
  await run(panel, 'أغلق التبويبات التي فتحتها');
  await expect(panel.getByTestId('result-card').last()).toContainText('Not confirmed by WebHand');
  expect(ollama.claimRequests).toHaveLength(1); // only for the empty list
  expect(agentPages(context)).toHaveLength(2);

  // The truth, in Arabic, is accepted.
  ollama.script([{ calls: [{ name: 'tabs_close_all_opened' }] }, { calls: [{ name: 'done', args: { summary: lie, actions_claimed: [{ type: 'close_tabs', count: 2 }] } }] }]);
  await run(panel, 'أغلق التبويبات التي فتحتها');
  await expect(panel.getByTestId('result-card').last()).not.toContainText('Not confirmed');
  expect(agentPages(context)).toHaveLength(0);
});

test('tab limit: the next tab is refused until one is closed; going over asks the user', async ({ context, worker, extensionId }) => {
  const { panel } = await setup(context, worker, extensionId, { maxAgentTabs: 2 });
  ollama.script([
    open(1),
    open(2),
    open(3),
    { calls: [{ name: 'tabs_close', args: { tab_id: { $match: 'tab_id (\\d+): "[^"]*" \\S+n=1' } } }] },
    open(3),
    open(4, { over_limit: true }),
    open(5, { over_limit: true }),
    done('Read the articles.'),
  ]);
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('research articles');
  await box.press('Enter');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('already has 2 tabs open (your limit is 2)', { timeout: 20_000 });
  await expect(card(panel, 'tabs_create', 2)).toHaveAttribute('data-status', 'error');
  await expect(card(panel, 'tabs_create', 3)).toHaveAttribute('data-status', 'done');
  expect(agentPages(context)).toHaveLength(2);
  await approval.getByRole('button', { name: 'Deny' }).click();
  await expect(card(panel, 'tabs_create', 4)).toHaveAttribute('data-status', 'denied');
  await expect(card(panel, 'tabs_create', 5)).toHaveAttribute('data-status', 'awaiting-approval');
  await approval.getByRole('button', { name: 'Approve', exact: true }).click();
  await idle(panel);
  expect(agentPages(context)).toHaveLength(3);
});

test('result card: "WebHand opened N tabs" with Keep and Close them', async ({ context, worker, extensionId }) => {
  const { page, other, panel } = await setup(context, worker, extensionId);
  const offer = panel.getByTestId('opened-tabs');
  ollama.script([open(1), done('Read one.')]);
  await run(panel, 'read one article');
  await expect(panel.getByTestId('result-card').getByTestId('opened-tabs')).toContainText('WebHand opened 1 tab.');
  await offer.getByRole('button', { name: 'Keep' }).click();
  await expect(offer).toHaveText('Kept 1 tab open.');

  await page.bringToFront();
  ollama.script([open(2), open(3), done('Read two.')]);
  await run(panel, 'read two articles');
  await expect(offer.last()).toContainText('WebHand opened 2 tabs.');
  await offer.last().getByRole('button', { name: 'Close them' }).click();
  await expect(offer.last()).toHaveText('Closed 2 tabs.');
  // Only that task's tabs: the kept one and mine stay.
  expect(agentPages(context).map((p) => new URL(p.url()).search)).toEqual(['?n=1']);
  for (const p of [page, other]) expect(p.isClosed()).toBe(false);
});

test('tabs with no record are reported, and closed only after the user approves', async ({ context, worker, extensionId }) => {
  const { page, panel } = await setup(context, worker, extensionId);
  ollama.script([open(1), open(2), done('Read two.')]);
  await run(panel, 'read two articles');
  await panel.evaluate(() => chrome.storage.local.remove('agent/tabs'));
  await page.bringToFront();
  ollama.script([{ calls: [{ name: 'tabs_close_all_opened' }] }, { calls: [{ name: 'tabs_close_all_opened', args: { include_unrecorded: true } }] }, done('Closed the 2 tabs.')]);
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('close the tabs you opened');
  await box.press('Enter');
  const approval = panel.getByTestId('approval');
  await expect(approval).toContainText('2 tabs in the WebHand group that WebHand has no record of opening', { timeout: 20_000 });
  expect(last()).toMatch(/Closed 0 tabs[\s\S]*STILL OPEN in the WebHand group/);
  expect(agentPages(context)).toHaveLength(2);
  await approval.getByRole('button', { name: 'Approve', exact: true }).click();
  await idle(panel);
  expect(agentPages(context)).toHaveLength(0);
  expect(page.isClosed()).toBe(false);
});

test('a starting tab in the user\'s own group stays there, and their group is off limits', async ({ context, worker, extensionId }) => {
  const { page, other, panel } = await setup(context, worker, extensionId);
  await worker.evaluate(
    async (urls) => {
      const tabs = await Promise.all(urls.map(async (u) => (await chrome.tabs.query({ url: u }))[0]!));
      const groupId = await chrome.tabs.group({ tabIds: tabs.map((t) => t.id!) as [number, ...number[]], createProperties: { windowId: tabs[0]!.windowId } });
      await chrome.tabGroups.update(groupId, { title: 'Work' });
    },
    [page.url(), other.url()],
  );
  ollama.script([open(1), { calls: [{ name: 'tabs_list' }] }, { calls: [{ name: 'tabs_close_all_opened' }] }, done('Closed the tab.')]);
  await run(panel, 'look at an article, then close it');
  expect(ollama.requests[2]!.messages.at(-1)!.content).toContain('2 tabs, 1 opened by you');
  expect(last()).toMatch(/^Closed 1 tab:/);
  const work = await worker.evaluate(async () => {
    const [g] = await chrome.tabGroups.query({ title: 'Work' });
    return (await chrome.tabs.query({ groupId: g!.id })).length;
  });
  expect(work).toBe(2);
});

const closeOpened: ScriptStep[] = [{ calls: [{ name: 'tabs_close_all_opened' }] }];

test('the extension is reloaded: "close the tabs you opened" closes exactly the 3 it opened', async ({ context, worker, extensionId }) => {
  const { page, other, panel } = await setup(context, worker, extensionId);
  ollama.script([open(1), open(2), open(3), done('Read three.')]);
  await run(panel, 'research three articles');
  // A tab of mine in the same group must survive.
  const created = context.waitForEvent('page');
  await panel.evaluate(async (url) => {
    const [g] = await chrome.tabGroups.query({ title: 'WebHand' });
    const t = await chrome.tabs.create({ windowId: g!.windowId, url });
    await chrome.tabs.group({ groupId: g!.id, tabIds: [t.id!] });
  }, `${fixtures.url}/forms.html`);
  const mine = await created;
  await mine.waitForLoadState();

  // The Reload button in chrome://extensions. Without developer mode Chrome would disable us instead.
  const extensions = await context.newPage();
  await extensions.goto('chrome://extensions');
  const again = context.waitForEvent('serviceworker');
  await extensions.evaluate(async (id) => {
    const dev = (chrome as unknown as { developerPrivate: { updateProfileConfiguration(o: object): Promise<void>; reload(id: string, o: object): Promise<void> } }).developerPrivate;
    await dev.updateProfileConfiguration({ inDeveloperMode: true });
    await dev.reload(id, { failQuietly: true });
  }, extensionId);
  const reloaded = await again;
  await extensions.close();
  expect(agentPages(context)).toHaveLength(3);

  await page.bringToFront();
  const panel2 = await openPanelOn(context, reloaded, extensionId, page);
  ollama.script([...closeOpened, done('Closed 3 tabs.')]);
  await run(panel2, 'close the tabs you opened');
  expect(last()).toMatch(/^Closed 3 tabs:/);
  expect(agentPages(context)).toHaveLength(0);
  for (const p of [page, other, mine]) expect(p.isClosed()).toBe(false);
});

test('Chrome is restarted: restored tabs are recognised by URL and group', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'webhand-restart-'));
  try {
    let context = await launchExtension(dir);
    let worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).host;
    const { panel } = await setup(context, worker, id);
    ollama.script([open(1), open(2), open(3), done('Read three.')]);
    await run(panel, 'research three articles');
    const ids = () => worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => t.url?.includes('article.html?n=')).map((t) => t.id!));
    const before = await ids();
    expect(before).toHaveLength(3);
    await panel.close();
    await context.close();

    context = await launchExtension(dir, ['--restore-last-session']);
    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await expect.poll(async () => (await ids()).length, { timeout: 15_000 }).toBe(3);
    const after = await ids();
    expect(after.filter((x) => before.includes(x))).toEqual([]); // new ids: only URL + group can match
    const page = context.pages().find((p) => p.url().includes('sharepoint.html'))!;
    const panel2 = await openPanelOn(context, worker, id, page);
    ollama.script([...closeOpened, done('Closed 3 tabs.')]);
    await run(panel2, 'close the tabs you opened');
    expect(last()).toMatch(/^Closed 3 tabs:/);
    expect(await ids()).toEqual([]);
    expect(page.isClosed()).toBe(false);
    await context.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
