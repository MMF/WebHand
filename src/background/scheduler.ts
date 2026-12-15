/**
 * Scheduled tasks via chrome.alarms (one alarm per schedule, re-armed after each run).
 * A run works unattended in a new background tab: anything that needs approval or an
 * answer is not done and is reported. The conversation is saved to history and a Chrome
 * notification says how it went.
 */
import { runTurn, type TurnInput } from '../agent/loop';
import { stopModelTest } from './modelTester';
import type { UIMessage } from '../shared/chat';
import { applyWorkerEvent } from '../shared/chatReducer';
import { toLPError } from '../shared/errors';
import { saveConversation } from '../shared/historyStore';
import { getRecording, stepsToText } from '../shared/recordings';
import { getSchedules, isActive, nextRun, onSchedulesChanged, parseAlert, runPrompt, shortAnswer, shouldNotify, updateSchedule, type Schedule } from '../shared/schedules';
import { getSettings } from '../shared/settings';
import { expandShortcut, getShortcuts, parseSlash } from '../shared/shortcuts';
import { OPEN_RUN_KEY, type OpenRunRequest } from '../shared/openRun';
import { newId } from '../ui/format';

const PREFIX = 'schedule:';
/** Notification ids: RUN|<window id>|<conversation id>, so a click needs no lookup. */
const RUN = 'schedule-run';
const running = new Set<string>();

export async function syncAlarms(): Promise<void> {
  const list = await getSchedules();
  const alarms = await chrome.alarms.getAll();
  for (const a of alarms) if (a.name.startsWith(PREFIX) && !list.some((s) => PREFIX + s.id === a.name)) await chrome.alarms.clear(a.name);
  const now = Date.now();
  for (const s of list) {
    const when = nextRun(s, now);
    if (when === null) await chrome.alarms.clear(PREFIX + s.id);
    else {
      const existing = alarms.find((a) => a.name === PREFIX + s.id);
      if (!existing || Math.abs(existing.scheduledTime - when) > 1000) await chrome.alarms.create(PREFIX + s.id, { when });
    }
  }
}

/** Resolve "/shortcut extra" to its full prompt (with recorded steps). */
export async function expandPrompt(text: string): Promise<{ text: string; shortcut?: string }> {
  const hit = parseSlash(text, await getShortcuts());
  if (!hit) return { text };
  const rec = hit.shortcut.recordingId ? await getRecording(hit.shortcut.recordingId) : undefined;
  return { text: expandShortcut(hit.shortcut, hit.extra, rec ? stepsToText(rec.steps) : undefined), shortcut: hit.shortcut.name };
}

async function waitForLoad(tabId: number): Promise<void> {
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t || t.status === 'complete') return;
    await new Promise((r) => setTimeout(r, 250));
  }
}

export async function runSchedule(id: string): Promise<void> {
  const s = (await getSchedules()).find((x) => x.id === id);
  if (!s || running.has(id)) return;
  running.add(id);
  stopModelTest();
  // Keep the service worker alive while the model works (extension API calls reset its idle timer).
  const keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  let tabId: number | undefined;
  try {
    const settings = await getSettings();
    const { text, shortcut } = await expandPrompt(s.prompt);
    const user: UIMessage = { id: newId(), role: 'user', content: text, ...(shortcut ? { shortcut } : {}) };
    const reply: UIMessage = { id: newId(), role: 'assistant', content: '', parts: [], model: settings.defaultModel, pending: true };
    let conv: UIMessage[] = [user, reply];
    let windowId: number | undefined;
    if (s.url) {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
      const tab = await chrome.tabs.create({ url: s.url, active: false, ...(win?.id !== undefined ? { windowId: win.id } : {}) });
      tabId = tab.id;
      windowId = tab.windowId;
      if (tabId !== undefined) await waitForLoad(tabId);
    } else {
      windowId = (await chrome.windows.getLastFocused().catch(() => null))?.id;
    }
    const input: TurnInput = {
      requestId: reply.id,
      model: settings.defaultModel,
      think: settings.thinkLevel,
      windowId: windowId ?? chrome.windows.WINDOW_ID_CURRENT,
      history: [],
      userText: runPrompt(s, text),
      screenshot: false,
      unattended: true,
      ...(tabId !== undefined ? { tabId } : { noTab: true }),
    };
    const signal = AbortSignal.timeout(10 * 60_000);
    let outcome: { answer?: string; unconfirmed?: boolean } = {};
    try {
      if (!settings.defaultModel) throw new Error('No default model is set in WebHand settings.');
      await runTurn(input, signal, (msg) => {
        conv = applyWorkerEvent(conv, msg);
        if (msg.type === 'chat/done') outcome = msg;
      });
    } catch (err) {
      conv = applyWorkerEvent(conv, { type: 'chat/error', requestId: reply.id, error: toLPError(err) });
    }
    const last = conv.at(-1);
    const tools = (last?.parts ?? []).flatMap((p) => (p.kind === 'tool' ? [p.tool] : []));
    const needsYou = tools.some((t) => t.status === 'denied');
    const status: Schedule['lastStatus'] = last?.error ? 'error' : needsYou ? 'needs-you' : 'ok';
    // The answer alone: what the agent did is in History.
    const { answer: full, alert } = s.notify === 'condition' ? parseAlert(outcome.answer ?? '') : { answer: outcome.answer ?? '', alert: undefined };
    const result = full.slice(0, 4000);
    const answer = `${outcome.unconfirmed ? 'Not confirmed: ' : ''}${shortAnswer(full) || 'Finished without an answer. Open the run in History for details.'}`;
    const message = last?.error ? last.error.message : answer;
    const convId = `sched-${s.id}-${Date.now()}`;
    await saveConversation({ id: convId, messages: conv, source: 'schedule', scheduleName: s.name, scheduleId: s.id, outcome: { status, answer: message.split('\n')[0] ?? '' } });
    await updateSchedule(s.id, { lastRun: Date.now(), lastStatus: status, lastAnswer: message, ...(!last?.error && result ? { lastResult: result } : {}), ...(s.repeat === 'once' ? { enabled: false } : {}) });
    if (shouldNotify(s, { status, message, result, alert })) {
      await chrome.notifications
        .create(`${RUN}|${windowId ?? ''}|${convId}`, {
          type: 'basic',
          iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
          title: s.name,
          message: last?.error ? `Failed: ${message}` : `${needsYou ? 'Needs you: ' : ''}${answer}`,
        })
        .catch(() => {});
    }
  } finally {
    clearInterval(keepAlive);
    if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
    running.delete(id);
    await syncAlarms();
  }
}

/** Clicking a run's notification opens that run in the side panel. */
chrome.notifications.onClicked.addListener((id) => {
  const [kind, win, conversationId] = id.split('|');
  if (kind !== RUN || !conversationId) return;
  const windowId = Number(win) || chrome.windows.WINDOW_ID_NONE;
  // Must run synchronously inside the click's user gesture.
  const opened = chrome.sidePanel.open({ windowId }).then(() => true, () => false);
  void (async () => {
    void chrome.notifications.clear(id);
    if (await opened) {
      const req: OpenRunRequest = { conversationId, windowId, at: Date.now() };
      await chrome.storage.session.set({ [OPEN_RUN_KEY]: req });
      await chrome.windows.update(windowId, { focused: true });
      return;
    }
    // That window is gone: show the run in a window of its own.
    const normal = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
    const query = new URLSearchParams({ run: conversationId, ...(normal?.id !== undefined ? { window: String(normal.id) } : {}) });
    await chrome.windows.create({ url: chrome.runtime.getURL(`src/sidepanel/index.html?${query}`), type: 'popup', width: 420, height: 760 });
  })();
});

async function onDue(id: string): Promise<void> {
  const s = (await getSchedules()).find((x) => x.id === id);
  // An alarm missed while the computer slept fires on waking, maybe outside the active hours.
  if (s && !isActive(s, Date.now())) return syncAlarms();
  return runSchedule(id);
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith(PREFIX)) void onDue(alarm.name.slice(PREFIX.length));
});
onSchedulesChanged(() => void syncAlarms());
chrome.runtime.onStartup.addListener(() => void syncAlarms());
void syncAlarms();
