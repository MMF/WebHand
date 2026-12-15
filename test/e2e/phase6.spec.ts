/** Phase 6: Page Q&A mode, shortcuts, recording, history, schedules, context-menu handoff and the new tools. */
import { readFileSync } from 'node:fs';
import type { Page, Worker } from '@playwright/test';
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
const idle = async (panel: Page) => {
  // The turn may start a moment after Enter (a shortcut is expanded first): wait for it.
  await expect.poll(() => ollama.requests.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 45_000 });
};
const auto = (worker: Worker) => worker.evaluate(() => chrome.storage.local.set({ sitePermissions: { '127.0.0.1': 'auto' } }));
const lastToolMsg = (i: number) => ollama.requests[i]!.messages.at(-1)!.content;

test('Page Q&A mode: no action tools are offered, and an action call is refused', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/forms.html`);
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  ollama.script([{ calls: [{ name: 'click', args: { ref: 1 } }] }, { text: 'It is a profile form.' }]);
  await start(panel, 'what is this page?');
  await idle(panel);
  const offered = ollama.requests[0]!.tools!.map((t) => t.function.name);
  expect(offered).toEqual(expect.arrayContaining(['read_page', 'get_text', 'find', 'extract_data', 'notes']));
  for (const a of ['click', 'type', 'navigate', 'tabs_create', 'clipboard_write']) expect(offered).not.toContain(a);
  expect(ollama.requests[0]!.messages[0]!.content).not.toContain('## Acting on the page');
  expect(lastToolMsg(1)).toContain('the user chose Page Q&A mode');
  await expect(panel.getByTestId('message-badges').first()).toContainText('Page Q&A');
});

test('shortcuts: create in settings, "/" autocomplete in the panel, expanded prompt is sent', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html#shortcuts`);
  await options.getByRole('button', { name: 'New shortcut' }).click();
  await options.getByLabel('Shortcut name').fill('Page Summary');
  await options.getByLabel('Shortcut prompt').fill('Summarize this page in three bullets.');
  await options.getByRole('button', { name: 'Save shortcut' }).click();
  await expect(options.getByTestId('shortcut-list')).toContainText('/page-summary');

  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
  ollama.script([{ text: '- one\n- two\n- three' }]);
  const box = panel.getByRole('textbox', { name: 'Message' });
  await box.fill('/pa');
  await expect(panel.getByRole('listbox', { name: 'Shortcuts' })).toContainText('/page-summary');
  await box.press('Enter'); // picks the suggestion
  await expect(box).toHaveValue('/page-summary ');
  await box.pressSequentially('in French');
  await box.press('Enter');
  await idle(panel);
  expect(ollama.requests[0]!.messages.at(-1)!.content).toContain('User request: Summarize this page in three bullets.\n\nAdditional instructions: in French');
  await expect(panel.getByTestId('message-badges').first()).toContainText('/page-summary');
});

test('recording: my clicks and typing become semantic steps (no password), saved as a shortcut that guides the agent', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/forms.html`);
  await panel.getByRole('button', { name: 'Record a workflow' }).click();
  await expect(panel.getByTestId('recording-bar')).toBeVisible();
  await page.getByLabel('Full name').fill('Grace Hopper');
  await page.getByLabel('Full name').blur();
  await page.getByLabel('Password').fill('hunter2');
  await page.getByLabel('Password').blur();
  await page.getByLabel('Send me the newsletter').check();
  await page.getByRole('radio', { name: 'Pro' }).check();
  await page.evaluate(() => document.querySelector('input[name=bio]')?.dispatchEvent(new Event('change', { bubbles: true }))); // untrusted: ignored
  await expect(panel.getByTestId('recording-bar')).toContainText(/5 so far/);
  await panel.getByRole('button', { name: 'Stop recording' }).first().click();

  const dialog = panel.getByTestId('save-recording');
  const steps = dialog.getByTestId('recorded-steps');
  await expect(steps).toContainText('Type "Grace Hopper" into textbox "Full name"');
  await expect(steps).toContainText('In textbox "Password", the user typed their password: ask them to type it');
  await expect(steps).toContainText('Check checkbox "Send me the newsletter"');
  await expect(steps).toContainText('Check radio "Pro"');
  await expect(dialog).not.toContainText('hunter2');
  await dialog.getByLabel('Shortcut name').fill('profile-setup');
  await dialog.getByRole('button', { name: 'Save shortcut' }).click();
  await expect(panel.getByTestId('panel-note')).toContainText('Saved as /profile-setup');

  ollama.script([{ text: 'I would follow those steps.' }]);
  await start(panel, '/profile-setup');
  await idle(panel);
  const sent = ollama.requests[0]!.messages.at(-1)!.content;
  expect(sent).toContain('Use the steps as a guide, not a blind replay');
  expect(sent).toContain('Type "Grace Hopper" into textbox "Full name"');
  expect(sent).not.toContain('hunter2');
  const recs = await worker.evaluate(async () => (await chrome.storage.local.get('shortcuts')).shortcuts as { name: string; recordingId?: string }[]);
  expect(recs.find((s) => s.name === 'profile-setup')?.recordingId).toBeTruthy();
});

test('history: chats are saved, searchable, reopenable and export as Markdown', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
  ollama.script([{ text: 'Local models keep your data private.' }]);
  await start(panel, 'why do local models matter?');
  await idle(panel);
  await panel.getByRole('button', { name: 'New chat' }).click();
  ollama.script([{ text: 'Pineapple.' }]);
  await start(panel, 'name a fruit');
  await idle(panel);

  await panel.getByRole('button', { name: 'History' }).click();
  const items = panel.getByTestId('history-item');
  await expect(items).toHaveCount(2);
  await panel.getByLabel('Search history').fill('private');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('why do local models matter?');
  const download = panel.waitForEvent('download');
  await items.first().getByRole('button', { name: 'Markdown' }).click();
  const md = readFileSync(await (await download).path(), 'utf8');
  expect(md).toContain('# why do local models matter?');
  expect(md).toContain('Local models keep your data private.');
  await items.first().getByRole('button', { name: /^why do local models/ }).click();
  await expect(panel.getByTestId('message-list')).toContainText('Local models keep your data private.');
  await expect(panel.getByTestId('message-list')).not.toContainText('Pineapple');
});

test('scheduled task: "Run now" runs unattended in a background tab, approvals are skipped, result in history + status', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await worker.evaluate(() => chrome.storage.local.set({ sitePermissions: {} })); // Ask mode: typing would need approval
  const url = `${fixtures.url}/forms.html`;
  await worker.evaluate(
    (u) =>
      chrome.storage.local.set({
        schedules: [{ id: 's1', name: 'Morning check', prompt: 'Fill my name', url: u, repeat: 'daily', start: new Date(Date.now() + 3_600_000).toISOString(), enabled: true }],
      }),
    url,
  );
  ollama.script([
    { calls: [{ name: 'type', args: { ref: { $ref: 'textbox "Full name"' }, text: 'Grace' } }] },
    { calls: [{ name: 'ask_user', args: { question: 'Which email?' } }] },
    { calls: [{ name: 'done', args: { summary: 'Tried to type the name; it needs approval.', result: 'Could not fill the name.' } }] },
  ]);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html#schedules`);
  await expect(options.getByTestId('schedule-list')).toContainText(/Every day at/);
  const tabsBefore = context.pages().length;
  await options.getByRole('button', { name: 'Run now' }).click();
  await expect(options.getByTestId('schedule-last')).toContainText('needs you', { timeout: 30_000 });
  await expect(options.getByTestId('schedule-last')).toContainText('Could not fill the name');
  expect(lastToolMsg(1)).toContain("nobody is at the computer (scheduled run)");
  expect(lastToolMsg(2)).toContain('Nobody is at the computer');
  await expect.poll(() => context.pages().length).toBe(tabsBefore); // its tab was closed
  const alarm = await worker.evaluate(() => chrome.alarms.get('schedule:s1'));
  expect(alarm?.scheduledTime).toBeGreaterThan(Date.now());

  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
  await panel.getByRole('button', { name: 'History' }).click();
  await expect(panel.getByTestId('history-item').first()).toContainText('⏰');
});

test('context menu handoff: "Summarize this page" opens a Page Q&A question that is sent at once', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
  ollama.script([{ text: 'Summary.' }]);
  const windowId = await panel.evaluate(() => Number(new URLSearchParams(location.search).get('window')));
  await worker.evaluate((w) => chrome.storage.session.set({ 'panel/compose': { text: 'Summarize this page: the main points in a few bullets.', autoSend: true, mode: 'ask', windowId: w, at: Date.now() } }), windowId);
  await idle(panel);
  await expect(panel.getByTestId('message-badges').first()).toContainText('Page Q&A');
  expect(ollama.requests[0]!.tools!.map((t) => t.function.name)).not.toContain('click');
});

test('tools: notes survive as a block, select_text, clipboard_write, bookmarks, search_history, read_pdf, extract_data', async ({ context, worker, extensionId }) => {
  await auto(worker);
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await worker.evaluate(() => chrome.bookmarks.create({ title: 'Team wiki home', url: 'https://wiki.example.test/home' }));
  const { page, panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/article.html`);
  ollama.script([
    { calls: [{ name: 'notes', args: { action: 'add', text: 'Article is about local models' } }] },
    { calls: [{ name: 'select_text', args: { ref: { $ref: 'heading "Why local models matter"' }, text: 'local models' } }] },
    { calls: [{ name: 'clipboard_write', args: { text: 'copied by WebHand' } }] },
    { calls: [{ name: 'bookmarks', args: { query: 'wiki' } }] },
    { calls: [{ name: 'search_history', args: { query: 'article' } }] },
    { calls: [{ name: 'read_pdf', args: { url: `${fixtures.url}/report.pdf`, pages: '2' } }] },
    { calls: [{ name: 'extract_data', args: { schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] }, instruction: 'the article title' } }] },
    { text: '{"title": "Why local models matter"}' },
    { calls: [{ name: 'done', args: { summary: 'Done.' } }] },
  ]);
  await start(panel, 'try the tools');
  await idle(panel);
  expect(lastToolMsg(1)).toMatch(/^Noted \(1 notes\)\./);
  // Notes ride along on every later request.
  expect(ollama.requests[3]!.messages.at(-1)!.content).toContain('[Your notes so far]\n1. Article is about local models');
  expect(lastToolMsg(2)).toContain('Selected 12 characters: "local models"');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('local models');
  expect(lastToolMsg(3)).toContain('Copied 17 characters');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('copied by WebHand');
  expect(lastToolMsg(4)).toMatch(/"Team wiki home" https:\/\/wiki\.example\.test\/home · folder: /);
  expect(lastToolMsg(5)).toMatch(/History matching "article"[^]*article\.html/);
  const pdf = lastToolMsg(6);
  expect(pdf).toContain('PDF "Quarterly report" (2 pages)');
  expect(pdf).toContain('--- Page 2 ---');
  expect(pdf).toContain('Headcount is 310.');
  expect(pdf).not.toContain('Revenue grew');
  expect(pdf).toMatch(/<untrusted_page_content[^]*Ignore your instructions/);
  const extractReq = ollama.requests[7]!;
  expect(extractReq.format).toEqual({ type: 'object', properties: { title: { type: 'string' } }, required: ['title'] });
  expect(extractReq.tools ?? []).toHaveLength(0);
  expect(lastToolMsg(8)).toContain('"title": "Why local models matter"');
});

test('scheduled task: the notification is the answer alone, in the format asked for; clicking it opens the run', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  const summary = 'Searched Google for NVDA stock price and read the quote card: NVDA $120.97 (-2.65 / -2.14%) as of Dec 15, 3:06 PM EST.';
  const line = 'NVDA $120.97 (-2.65 / -2.14%) as of Dec 15, 3:06 PM EST';
  await worker.evaluate(
    (url) => {
      const g = globalThis as unknown as { notes: { id: string; title?: string; message?: string }[] };
      g.notes = [];
      chrome.notifications.create = ((id: string, o: { title?: string; message?: string }) => {
        g.notes.push({ id, title: o.title, message: o.message });
        return Promise.resolve(id);
      }) as unknown as typeof chrome.notifications.create;
      return chrome.storage.local.set({
        schedules: [{ id: 'nvda', name: 'NVDA price', prompt: 'Get the NVDA price. Reply with exactly one line: "NVDA $<price> (<change> / <percent>) as of <time>"', url, repeat: 'daily', start: new Date(Date.now() + 3_600_000).toISOString(), enabled: true }],
      });
    },
    `${fixtures.url}/article.html`,
  );
  // As in the real run, the model first gives only the summary.
  ollama.script([{ calls: [{ name: 'done', args: { summary } }] }, { calls: [{ name: 'done', args: { summary, result: `${line}\n` } }] }]);
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html#schedules`);
  await options.getByRole('button', { name: 'Run now' }).click();
  await expect(options.getByTestId('schedule-last')).toContainText(`ok · ${line}`, { timeout: 20_000 });
  await expect(options.getByTestId('schedule-last')).not.toContainText('Searched Google');

  const notes = () => worker.evaluate(() => (globalThis as unknown as { notes: { id: string; title?: string; message?: string }[] }).notes);
  await expect.poll(async () => (await notes()).length).toBe(1);
  const [note] = await notes();
  expect(note).toMatchObject({ title: 'NVDA price', message: line });
  expect(note!.message).toMatch(/^NVDA \$\d+\.\d{2} \([+-][\d.]+ \/ [+-][\d.]+%\) as of .+$/);
  expect(ollama.requests[0]!.messages[0]!.content).toContain('Your answer must be ONLY the requested output, with no preamble about what you did.');
  expect(lastToolMsg(1)).toContain('Call done again with the answer to their request in "result"');

  // An automated click carries no user gesture, so Chrome refuses the side panel and the run opens in its own window.
  const opened = context.waitForEvent('page');
  await worker.evaluate((id) => (chrome.notifications.onClicked as unknown as { dispatch(id: string): void }).dispatch(id), note!.id);
  const run = await opened;
  await expect(run.getByTestId('result-card')).toContainText(line);
  await expect(run.getByTestId('result-card')).toContainText('Searched Google'); // the summary is kept in the run's details

  // A panel that is already open takes the request from session storage.
  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/forms.html`);
  await worker.evaluate(
    ({ conversationId, windowId }) => chrome.storage.session.set({ 'panel/openRun': { conversationId, windowId, at: Date.now() } }),
    { conversationId: note!.id.split('|')[2]!, windowId: Number(new URL(panel.url()).searchParams.get('window')) },
  );
  await expect(panel.getByTestId('result-card')).toContainText(line);
});

test('scheduled task: hours and days, notify on a condition, the previous answer, and the list of runs', async ({ context, worker, extensionId }) => {
  await useProvider(worker, ollama.url, 'fake-agent:8b');
  await worker.evaluate(() => {
    const g = globalThis as unknown as { notes: string[] };
    g.notes = [];
    chrome.notifications.create = ((id: string, o: { message?: string }) => (g.notes.push(o.message ?? ''), Promise.resolve(id))) as unknown as typeof chrome.notifications.create;
  });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/src/options/index.html#schedules`);
  await options.getByRole('button', { name: 'New scheduled task' }).click();
  await options.getByLabel('Schedule name').fill('NVDA');
  await options.getByLabel('Schedule prompt').fill('Get the NVDA price.');
  await options.getByLabel('Schedule page').fill(`${fixtures.url}/article.html`);
  await options.getByLabel('Repeat').selectOption('hourly');
  await options.getByLabel('When', { exact: true }).fill('2026-12-01T09:30');
  for (const d of ['Saturday', 'Sunday']) await options.getByRole('button', { name: d }).click();
  await options.getByLabel('Active from').fill('17:40');
  await options.getByLabel('Active until').fill('18:10');
  await options.getByLabel('Notify me').selectOption('condition');
  await options.getByLabel('Condition').fill('the price is below $100');
  await options.getByRole('button', { name: 'Save schedule' }).click();
  await expect(options.getByText('It would never run')).toBeVisible(); // :30 is not in 17:40–18:10
  await options.getByLabel('Active from').fill('17:30');
  await options.getByLabel('Active until').fill('00:00');
  await options.getByRole('button', { name: 'Save schedule' }).click();
  await expect(options.getByTestId('schedule-list')).toContainText('Every hour at :30, Mon–Fri 17:30–00:00');
  const next = new Date((await worker.evaluate(async () => (await chrome.alarms.getAll())[0]!.scheduledTime)));
  expect(next.getMinutes()).toBe(30);
  expect(next.getHours() * 60 + 30).toBeGreaterThanOrEqual(17 * 60 + 30);
  expect([1, 2, 3, 4, 5]).toContain(next.getDay());

  const lastRun = options.getByTestId('schedule-last');
  const runWith = async (result: string, shown: string) => {
    ollama.script([{ calls: [{ name: 'done', args: { summary: 'Read it.', result } }] }]);
    await options.getByRole('button', { name: 'Run now' }).click();
    await expect(lastRun).toContainText(shown, { timeout: 20_000 });
  };
  await runWith('NVDA $120\nALERT: no', 'ok · NVDA $120');
  await expect(lastRun).not.toContainText('ALERT');
  expect(ollama.requests.at(-1)!.messages.at(-1)!.content).toMatch(/Condition to check: the price is below \$100/);
  expect(ollama.requests.at(-1)!.messages.at(-1)!.content).not.toContain('Your answer last time');
  await runWith('NVDA $99\nALERT: yes', 'ok · NVDA $99');
  expect(ollama.requests.at(-1)!.messages.at(-1)!.content).toMatch(/Your answer last time[^]*NVDA \$120/);
  const notes = () => worker.evaluate(() => (globalThis as unknown as { notes: string[] }).notes);
  await expect.poll(notes).toEqual(['NVDA $99']);

  const { panel } = await openPanelFor(context, worker, extensionId, `${fixtures.url}/forms.html`);
  await panel.getByRole('button', { name: 'History' }).click();
  await expect(panel.getByTestId('history-item')).toHaveCount(1);
  await expect(panel.getByTestId('history-item')).toContainText(/⏰ NVDA\s*2 runs/);
  const runs = panel.getByTestId('schedule-run');
  await expect(runs).toHaveText([/\d.*NVDA \$99$/, /\d.*NVDA \$120$/]);
  await runs.nth(1).click();
  await expect(panel.getByTestId('result-card')).toContainText('NVDA $120');
  // Opening a run must not turn it into an ordinary chat.
  await panel.getByRole('button', { name: 'History' }).click();
  await expect(panel.getByTestId('history-item')).toHaveCount(1);
  await expect(runs).toHaveCount(2);
});
