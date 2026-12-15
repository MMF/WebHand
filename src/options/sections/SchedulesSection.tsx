import { useEffect, useState } from 'react';
import { describeRepeat, getSchedules, nextRun, onSchedulesChanged, saveSchedules, type NotifyWhen, type Repeat, type Schedule } from '../../shared/schedules';
import { newId } from '../../ui/format';
import { btn, input } from '../ui';

/** Shown from Monday. */
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** datetime-local value for a timestamp, in local time. */
const localInput = (ms: number) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};

function Editor({ initial, onDone }: { initial: Schedule | null; onDone: () => void }) {
  const [s, setS] = useState<Schedule>(
    initial ?? { id: newId(), name: '', prompt: '', url: '', repeat: 'daily', start: new Date(Date.now() + 3600_000).toISOString(), enabled: true },
  );
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<Schedule>) => setS({ ...s, ...p });
  const save = async () => {
    if (!s.name.trim() || !s.prompt.trim()) return setError('Give it a name and a prompt.');
    if (s.url && !/^https?:\/\//.test(s.url)) return setError('The start page must be an http(s) URL.');
    if (s.enabled && s.repeat !== 'once' && nextRun(s, Date.now()) === null) return setError('It would never run: no start time falls inside the active days and hours.');
    const list = await getSchedules();
    const old = list.find((x) => x.id === s.id);
    // It may have run while this form was open. An answer to another prompt is nothing to compare with.
    const { lastRun, lastStatus, lastAnswer, lastResult } = old ?? s;
    const next: Schedule = { ...s, lastRun, lastStatus, lastAnswer, lastResult: old?.prompt === s.prompt ? lastResult : undefined };
    await saveSchedules(old ? list.map((x) => (x.id === s.id ? next : x)) : [...list, next]);
    onDone();
  };
  return (
    <div className="space-y-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800" data-testid="schedule-editor">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs text-zinc-500">Name</span>
          <input aria-label="Schedule name" className={input} value={s.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-zinc-500">Start page (opened in a background tab; empty = no page)</span>
          <input aria-label="Schedule page" className={input} value={s.url} placeholder="https://…" onChange={(e) => set({ url: e.target.value.trim() })} />
        </label>
      </div>
      <label className="block">
        <span className="mb-1 block text-xs text-zinc-500">Prompt or /shortcut</span>
        <textarea aria-label="Schedule prompt" className={`${input} min-h-32`} value={s.prompt} onChange={(e) => set({ prompt: e.target.value })} />
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1 block text-xs text-zinc-500">Repeat</span>
          <select aria-label="Repeat" className={input} value={s.repeat} onChange={(e) => set({ repeat: e.target.value as Repeat })}>
            <option value="once">Once</option>
            <option value="hourly">Hourly</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-zinc-500">{s.repeat === 'once' ? 'When' : 'Starting'}</span>
          <input
            aria-label="When"
            type="datetime-local"
            className={input}
            value={localInput(new Date(s.start).getTime())}
            onChange={(e) => e.target.value && set({ start: new Date(e.target.value).toISOString() })}
          />
        </label>
        {s.repeat === 'weekly' && (
          <label className="block">
            <span className="mb-1 block text-xs text-zinc-500">Day</span>
            <select aria-label="Weekday" className={input} value={s.weekday ?? new Date(s.start).getDay()} onChange={(e) => set({ weekday: Number(e.target.value) })}>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {(s.repeat === 'hourly' || s.repeat === 'daily') && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <div role="group" aria-label="Active days">
            <span className="mb-1 block text-xs text-zinc-500">Active days</span>
            <div className="flex gap-1">
              {ORDER.map((d) => {
                const days = s.days?.length ? s.days : ORDER;
                const on = days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-label={WEEKDAYS[d]}
                    aria-pressed={on}
                    onClick={() => set({ days: on ? days.filter((x) => x !== d) : [...days, d] })}
                    className={`h-8 w-9 rounded-md border text-xs ${on ? 'border-indigo-500 bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300' : 'border-zinc-300 text-zinc-500 dark:border-zinc-700'}`}
                  >
                    {WEEKDAYS[d]?.slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </div>
          {s.repeat === 'hourly' && (
            <>
              <label className="block">
                <span className="mb-1 block text-xs text-zinc-500">Active from</span>
                <input aria-label="Active from" type="time" className={input} value={s.from ?? ''} onChange={(e) => set({ from: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-zinc-500">until</span>
                <input aria-label="Active until" type="time" className={input} value={s.to ?? ''} onChange={(e) => set({ to: e.target.value })} />
              </label>
            </>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1 block text-xs text-zinc-500">Notify me</span>
          <select aria-label="Notify me" className={input} value={s.notify ?? 'always'} onChange={(e) => set({ notify: e.target.value as NotifyWhen })}>
            <option value="always">After every run</option>
            <option value="changed">If the result changed</option>
            <option value="condition">If a condition is met</option>
          </select>
        </label>
        {s.notify === 'condition' && (
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs text-zinc-500">Condition (empty = it is in the prompt)</span>
            <input aria-label="Condition" className={input} value={s.condition ?? ''} placeholder="The price is below $100" onChange={(e) => set({ condition: e.target.value })} />
          </label>
        )}
      </div>
      <p className="text-xs text-zinc-500">Runs without you: anything that needs your approval (or a question) is skipped and reported. Every run is in History. Each run also gets the previous answer to compare with.</p>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className={btn.primary} onClick={() => void save()}>
          Save schedule
        </button>
        <button type="button" className={btn.ghost} onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Scheduled tasks (chrome.alarms). */
export function SchedulesSection() {
  const [list, setList] = useState<Schedule[]>([]);
  const [editing, setEditing] = useState<Schedule | 'new' | null>(null);
  useEffect(() => {
    void getSchedules().then(setList);
    return onSchedulesChanged(setList);
  }, []);
  const toggle = (s: Schedule) => void saveSchedules(list.map((x) => (x.id === s.id ? { ...x, enabled: !x.enabled } : x)));
  const remove = (s: Schedule) => void saveSchedules(list.filter((x) => x.id !== s.id));
  return (
    <div className="space-y-3">
      {list.length > 0 && (
        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800" data-testid="schedule-list">
          {list.map((s) => {
            const next = nextRun(s, Date.now());
            return (
              <li key={s.id} className="flex items-start gap-2 py-3 first:pt-0">
                <input type="checkbox" aria-label={`Enable ${s.name}`} checked={s.enabled} onChange={() => toggle(s)} className="switch mt-0.5 mr-1" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{s.name}</div>
                  <div className="text-xs text-zinc-500">
                    {describeRepeat(s)}
                    {next ? ` · next ${new Date(next).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : ''}
                    {s.url ? ` · ${s.url}` : ''}
                  </div>
                  {s.lastRun && (
                    <div className="text-xs whitespace-pre-line" data-testid="schedule-last">
                      Last run {new Date(s.lastRun).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}:{' '}
                      <span className={s.lastStatus === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                        {s.lastStatus === 'needs-you' ? 'needs you' : s.lastStatus}
                      </span>
                      {s.lastAnswer && ` · ${s.lastAnswer}`}
                    </div>
                  )}
                </div>
                <button type="button" className={btn.accent} onClick={() => void chrome.runtime.sendMessage({ type: 'schedule/run', id: s.id })}>
                  Run now
                </button>
                <button type="button" className={btn.ghost} onClick={() => setEditing(s)}>
                  Edit
                </button>
                <button type="button" aria-label={`Delete ${s.name}`} className={btn.danger} onClick={() => remove(s)}>
                  Delete
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {editing ? (
        <Editor key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
      ) : (
        <button type="button" className={btn.secondary} onClick={() => setEditing('new')}>
          New scheduled task
        </button>
      )}
    </div>
  );
}
