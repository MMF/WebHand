/** Phase 4: the agent's own tabs (group, tabs_* tools) and the on-page kill switch. */
import type { Page } from '@playwright/test';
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
test.beforeEach(() => {
  ollama.requests.length = 0;
  ollama.script([]);
});

async function start(panel: Page, text: string) {
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill(text);
  await box.press('Enter');
}
const idle = (panel: Page) => expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 45_000 });
const toolResult = (i: number) => ollama.requests[i]!.messages.at(-1)!.content;

test('tabs_create opens a tab in the LocalPilot group and works there; tabs_list; tabs_close only closes agent tabs; other tabs are off limits', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const other = await context.newPage();
  await other.goto(`${fixtures.url}/article.html`);
  const otherId = await worker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]!.id!, other.url());
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/sharepoint.html`);
  ollama.script([
    { calls: [{ name: 'tabs_create', args: { url: `${fixtures.url}/forms.html` } }] },
    { calls: [{ name: 'tabs_list' }] },
    { calls: [{ name: 'switch_tab', args: { tab_id: otherId } }] },
    { calls: [{ name: 'tabs_close', args: { tab_id: { $match: 'tab_id (\\d+): "My files' } } }] },
    { calls: [{ name: 'tabs_close', args: { tab_id: { $match: 'switched to tab_id (\\d+)' } } }] },
    { calls: [{ name: 'done', args: { summary: 'Checked the form and closed its tab.' } }] },
  ]);
  await start(panel, 'open the form in a new tab, then close it');
  await idle(panel);

  expect(toolResult(1)).toMatch(/Opened and switched to tab_id \d+: "Forms test page"/);
  expect(toolResult(1)).toContain('<untrusted_page_content');
  expect(toolResult(2)).toMatch(/→ tab_id \d+: "Forms test page"/);
  expect(toolResult(2)).toMatch(/ {2}tab_id \d+: "My files - OneDrive"/);
  expect(toolResult(2)).not.toContain('Why local models matter'); // the user's other tab is not listed
  const groups = await worker.evaluate(async () => {
    const gs = await chrome.tabGroups.query({});
    return Promise.all(gs.map(async (g) => ({ title: g.title, color: g.color, tabs: (await chrome.tabs.query({ groupId: g.id })).map((t) => t.title) })));
  });
  expect(groups).toEqual([{ title: 'LocalPilot', color: 'purple', tabs: ['My files - OneDrive'] }]); // after the form tab was closed
  expect(toolResult(3)).toMatch(new RegExp(`Tab ${otherId} is not one of your tabs`));
  expect(toolResult(4)).toContain("That is the user's own tab, where the task started; it stays open.");
  expect(toolResult(5)).toMatch(/Closed tab \d+\. You are now working in tab_id \d+: "My files - OneDrive"/);
  expect(context.pages().some((p) => p.url().includes('forms.html'))).toBe(false);
  await expect(page).toHaveURL(/sharepoint/);
  expect(other.isClosed()).toBe(false);
});

test('the Stop button on the page glow is a kill switch', async ({ context, worker, extensionId }) => {
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/tools.html`);
  ollama.script([{ calls: [{ name: 'wait', args: { ms: 20_000 } }] }, { calls: [{ name: 'done', args: { summary: 'should not get here' } }] }]);
  await start(panel, 'wait a while');
  await expect(panel.locator('[data-testid=tool-card][data-tool="wait"]')).toBeVisible({ timeout: 10_000 });

  // The pill lives in a closed shadow root: find it through CDP's piercing DOM.
  const cdp = await context.newCDPSession(page);
  type Node = { nodeId: number; attributes?: string[]; children?: Node[]; shadowRoots?: Node[] };
  const find = (n: Node): Node | null => {
    const a = n.attributes ?? [];
    if (a[a.indexOf('id') + 1] === 'stop' && a.includes('id')) return n;
    for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) {
      const f = find(c);
      if (f) return f;
    }
    return null;
  };
  let stop: Node | null = null;
  await expect.poll(async () => {
    const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: Node };
    stop = find(root);
    return Boolean(stop);
  }).toBe(true);
  const { model } = (await cdp.send('DOM.getBoxModel', { nodeId: (stop as unknown as Node).nodeId })) as { model: { content: number[] } };
  const [x1, y1, , , x3, y3] = model.content as [number, number, number, number, number, number];
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);

  await idle(panel);
  await expect(panel.locator('[data-testid=tool-card][data-tool="wait"]')).toHaveAttribute('data-status', 'stopped');
  expect(ollama.requests.length).toBe(1); // the model was never asked again
});
