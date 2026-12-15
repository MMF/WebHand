/**
 * Scheduled tasks via chrome.alarms (one alarm per schedule, re-armed after each run).
 * A run works unattended in a new background tab: anything that needs approval or an
 * answer is not done and is reported. The conversation is saved to history and a Chrome
 * notification says how it went.
 */
import { runTurn, type TurnInput } from '../agent/loop';
import type { UIMessage } from '../shared/chat';
import { applyWorkerEvent, messageText } from '../shared/chatReducer';
import { toLPError } from '../shared/errors';
import { saveConversation } from '../shared/historyStore';
import { getRecording, stepsToText } from '../shared/recordings';
import { getSchedules, nextRun, onSchedulesChanged, updateSchedule, type Schedule } from '../shared/schedules';
import { getSettings } from '../shared/settings';
import { expandShortcut, getShortcuts, parseSlash } from '../shared/shortcuts';
import { newId } from '../ui/format';

const PREFIX = 'schedule:';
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
      userText: text,
      screenshot: false,
      unattended: true,
      ...(tabId !== undefined ? { tabId } : { noTab: true }),
    };
    const signal = AbortSignal.timeout(10 * 60_000);
    try {
      if (!settings.defaultModel) throw new Error('No default model is set in LocalPilot options.');
      await runTurn(input, signal, (msg) => (conv = applyWorkerEvent(conv, msg)));
    } catch (err) {
      conv = applyWorkerEvent(conv, { type: 'chat/error', requestId: reply.id, error: toLPError(err) });
    }
    const last = conv.at(-1);
    const tools = (last?.parts ?? []).flatMap((p) => (p.kind === 'tool' ? [p.tool] : []));
    const final = tools.find((t) => t.final)?.final;
    const needsYou = tools.some((t) => t.status === 'denied');
    const status: Schedule['lastStatus'] = last?.error ? 'error' : needsYou ? 'needs-you' : 'ok';
    const summary = last?.error ? `Failed: ${last.error.message}` : (final?.summary ?? (last ? messageText(last).slice(0, 300) : '')) || 'Finished.';
    await saveConversation({ id: `sched-${s.id}-${Date.now()}`, messages: conv, source: 'schedule', scheduleName: s.name });
    await updateSchedule(s.id, { lastRun: Date.now(), lastStatus: status, lastSummary: summary, ...(s.repeat === 'once' ? { enabled: false } : {}) });
    await chrome.notifications
      .create(`${PREFIX}${s.id}:${Date.now()}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
        title: `LocalPilot · ${s.name}${status === 'needs-you' ? ' (needs you)' : status === 'error' ? ' (failed)' : ''}`,
        message: summary.slice(0, 250),
      })
      .catch(() => {});
  } finally {
    clearInterval(keepAlive);
    if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
    running.delete(id);
    await syncAlarms();
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name.startsWith(PREFIX)) void runSchedule(alarm.name.slice(PREFIX.length));
});
onSchedulesChanged(() => void syncAlarms());
chrome.runtime.onStartup.addListener(() => void syncAlarms());
void syncAlarms();
