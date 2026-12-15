/** Scheduled tasks: a prompt or shortcut run by chrome.alarms; results go to history. */
export type Repeat = 'once' | 'hourly' | 'daily' | 'weekly';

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
  enabled: boolean;
  lastRun?: number;
  lastStatus?: 'ok' | 'error' | 'needs-you';
  /** The answer of the last run (or why it failed), as in its notification. */
  lastAnswer?: string;
}

/** An answer as a notification shows it: its first two lines, without blank lines or code fences. */
export function shortAnswer(answer: string | undefined): string {
  const lines = (answer ?? '').split('\n').map((l) => l.trim());
  return lines.filter((l) => l && !l.startsWith('```')).slice(0, 2).join('\n');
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

/**
 * Next run strictly after `now` (ms), or null if a one-off has passed. Daily/weekly keep the
 * start's local time of day; hourly keeps its minute.
 */
export function nextRun(s: Pick<Schedule, 'repeat' | 'start' | 'weekday' | 'enabled'>, now: number): number | null {
  if (!s.enabled) return null;
  const start = new Date(s.start).getTime();
  if (!Number.isFinite(start)) return null;
  if (s.repeat === 'once') return start > now ? start : null;
  if (start > now && s.repeat !== 'weekly') return start;
  const d = new Date(Math.max(now, start));
  const base = new Date(start);
  if (s.repeat === 'hourly') {
    d.setMinutes(base.getMinutes(), 0, 0);
    while (d.getTime() <= now || d.getTime() < start) d.setHours(d.getHours() + 1);
    return d.getTime();
  }
  d.setHours(base.getHours(), base.getMinutes(), 0, 0);
  if (s.repeat === 'daily') {
    while (d.getTime() <= now || d.getTime() < start) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  const wd = s.weekday ?? base.getDay();
  while (d.getTime() <= now || d.getTime() < start || d.getDay() !== wd) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function describeRepeat(s: Pick<Schedule, 'repeat' | 'start' | 'weekday'>): string {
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
