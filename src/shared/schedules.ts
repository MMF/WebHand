/** Scheduled tasks: a prompt or shortcut run by chrome.alarms; results go to history. */
import { wrapUntrusted } from './untrusted';

export type Repeat = 'once' | 'hourly' | 'daily' | 'weekly';
/** When a finished run shows a notification. Every run is in History either way. */
export type NotifyWhen = 'always' | 'changed' | 'condition';

export interface Schedule {
  id: string;
  name: string;
  /** What to do: a prompt, or "/shortcut extra". */
  prompt: string;
  /** Open this page first (the agent works in a new background tab). Empty = no page. */
  url: string;
  repeat: Repeat;
  /** once: ISO date-time. Others: first run / anchor, ISO. */
  start: string;
  /** weekly: 0 = Sunday … 6. */
  weekday?: number;
  /** hourly and daily: only on these days, 0 = Sunday. None or all = every day. */
  days?: number[];
  /** hourly: only between these times, "HH:MM". `to` is exclusive; to ≤ from runs past midnight. */
  from?: string;
  to?: string;
  /** Default: always. */
  notify?: NotifyWhen;
  /** notify = condition: what to check. Empty = the condition is in the prompt. */
  condition?: string;
  enabled: boolean;
  lastRun?: number;
  lastStatus?: 'ok' | 'error' | 'needs-you';
  /** The answer of the last run (or why it failed), as in its notification. */
  lastAnswer?: string;
  /** The whole answer of the last run that gave one: the next run gets it to compare with. */
  lastResult?: string;
}

/** An answer as a notification shows it: its first two lines, without blank lines or code fences. */
export function shortAnswer(answer: string | undefined): string {
  const lines = (answer ?? '').split('\n').map((l) => l.trim());
  return lines.filter((l) => l && !l.startsWith('```')).slice(0, 2).join('\n');
}

const ALERT = /(?:^|\s)[*_`]*ALERT[*_`]*\s*:\s*[*_`]*(yes|no)\b[*_`.\s]*$/i;

/** Split off the "ALERT: yes/no" that ends the answer of a run with a condition. */
export function parseAlert(answer: string): { answer: string; alert?: boolean } {
  const m = ALERT.exec(answer);
  return m ? { answer: answer.slice(0, m.index).trim(), alert: m[1]?.toLowerCase() === 'yes' } : { answer };
}

/** The prompt of a run: the user's, plus the last answer and the condition to report on. */
export function runPrompt(s: Pick<Schedule, 'notify' | 'condition' | 'lastRun' | 'lastResult'>, prompt: string): string {
  const parts = [prompt];
  if (s.lastResult) {
    parts.push(
      `This is a repeated task. Your answer last time${s.lastRun ? ` (${new Date(s.lastRun).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })})` : ''} is below, only to compare with. Get the current information again; never copy it from here.${s.notify === 'changed' ? ' If nothing has changed, give the same answer in the same words.' : ''}\n${wrapUntrusted(s.lastResult, { title: 'previous answer' })}`,
    );
  }
  if (s.notify === 'condition') {
    parts.push(
      `${s.condition?.trim() ? `Condition to check: ${s.condition.trim()}` : 'Check the condition given in the request.'}\nWhatever format was asked for, add one last line to your answer: "ALERT: yes" if the condition is met now, "ALERT: no" if it is not.`,
    );
  }
  return parts.join('\n\n');
}

const same = (a: string | undefined, b: string | undefined) => (a ?? '').replace(/\s+/g, ' ').trim() === (b ?? '').replace(/\s+/g, ' ').trim();

/**
 * Should this run show a notification? `s` is the schedule as it was before the run. Trouble
 * (an error, or a step that needs the user) is told once, not on every run.
 */
export function shouldNotify(s: Pick<Schedule, 'notify' | 'lastStatus' | 'lastAnswer' | 'lastResult'>, run: { status: Schedule['lastStatus']; message: string; result?: string | undefined; alert?: boolean | undefined }): boolean {
  if (!s.notify || s.notify === 'always') return true;
  if (run.status !== 'ok') return run.status !== s.lastStatus || !same(run.message, s.lastAnswer);
  // No verdict from the model: better one notification too many than a missed alert.
  if (s.notify === 'condition') return run.alert !== false;
  return s.lastStatus !== 'ok' || !same(run.result, s.lastResult);
}

const KEY = 'schedules';

export async function getSchedules(): Promise<Schedule[]> {
  const r = await chrome.storage.local.get(KEY);
  return (r[KEY] as Schedule[] | undefined) ?? [];
}

export async function saveSchedules(list: Schedule[]): Promise<void> {
  await chrome.storage.local.set({ [KEY]: list });
}

export async function updateSchedule(id: string, patch: Partial<Schedule>): Promise<void> {
  await saveSchedules((await getSchedules()).map((s) => (s.id === id ? { ...s, ...patch } : s)));
}

export function onSchedulesChanged(fn: (list: Schedule[]) => void): () => void {
  const l = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && c[KEY]) fn((c[KEY].newValue as Schedule[] | undefined) ?? []);
  };
  chrome.storage.onChanged.addListener(l);
  return () => chrome.storage.onChanged.removeListener(l);
}

const minutes = (hm: string | undefined, fallback: number) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

type Timing = Pick<Schedule, 'repeat' | 'start' | 'weekday' | 'days' | 'from' | 'to'>;

/** Is `at` inside the schedule's active days and hours (local time)? */
export function isActive(s: Pick<Timing, 'repeat' | 'days' | 'from' | 'to'>, at: number): boolean {
  if (s.repeat === 'once' || s.repeat === 'weekly') return true;
  const d = new Date(at);
  const onDay = (day: number) => !s.days?.length || s.days.includes((day + 7) % 7);
  if (s.repeat === 'daily') return onDay(d.getDay());
  const from = minutes(s.from, 0);
  const to = minutes(s.to, 0) || 24 * 60;
  const now = d.getHours() * 60 + d.getMinutes();
  if (from === to) return onDay(d.getDay());
  if (from < to) return now >= from && now < to && onDay(d.getDay());
  // Past midnight: the early hours belong to the day before.
  return (now >= from && onDay(d.getDay())) || (now < to && onDay(d.getDay() - 1));
}

/**
 * The next time a schedule should run after `now`, or null. Daily and weekly keep the
 * start's local time of day; hourly keeps its minute. Active days and hours are respected;
 * null if they leave no time at all.
 */
export function nextRun(s: Timing & Pick<Schedule, 'enabled'>, now: number): number | null {
  if (!s.enabled) return null;
  const start = new Date(s.start).getTime();
  if (!Number.isFinite(start)) return null;
  if (s.repeat === 'once') return start > now ? start : null;
  const base = new Date(start);
  const d = new Date(Math.max(now, start));
  if (s.repeat === 'hourly') d.setMinutes(base.getMinutes(), base.getSeconds(), base.getMilliseconds());
  else d.setHours(base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds());
  const weekday = s.weekday ?? base.getDay();
  // A bit more than a week of candidates covers every combination of days and hours.
  for (let i = 0; i < 24 * 9; i++) {
    const t = d.getTime();
    if (t > now && t >= start && (s.repeat !== 'weekly' || d.getDay() === weekday) && isActive(s, t)) return t;
    if (s.repeat === 'hourly') d.setHours(d.getHours() + 1);
    else d.setDate(d.getDate() + 1);
  }
  return null;
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Mon–Fri 17:30–00:00", or '' when there is no limit. */
function describeActive(s: Timing): string {
  if (s.repeat !== 'hourly' && s.repeat !== 'daily') return '';
  const days = [...new Set(s.days ?? [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const pos = days.map((d) => (d + 6) % 7);
  const run = days.length > 2 && pos.every((p, i) => i === 0 || p === (pos[i - 1] as number) + 1);
  const when = days.length === 0 || days.length === 7 ? '' : run ? `${DAY[days[0] as number]}–${DAY[days.at(-1) as number]}` : days.map((d) => DAY[d]).join(', ');
  const hours = s.repeat === 'hourly' && (s.from || s.to) ? `${s.from || '00:00'}–${s.to || '00:00'}` : '';
  return [when, hours].filter(Boolean).join(' ');
}

export function describeRepeat(s: Timing): string {
  const active = describeActive(s);
  return `${describeTimes(s)}${active ? `, ${active}` : ''}`;
}

function describeTimes(s: Timing): string {
  const t = new Date(s.start);
  const hm = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  switch (s.repeat) {
    case 'once':
      return `Once, ${t.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
    case 'hourly':
      return `Every hour at :${String(t.getMinutes()).padStart(2, '0')}`;
    case 'daily':
      return `Every day at ${hm}`;
    case 'weekly':
      return `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][s.weekday ?? t.getDay()]} at ${hm}`;
  }
}
