import { describe, expect, it } from 'vitest';
import type { UIMessage } from '../../src/shared/chat';
import { applyWorkerEvent, messageText } from '../../src/shared/chatReducer';
import { filterConversations, groupRuns, runLine, titleFor, toMarkdown, type Conversation } from '../../src/shared/historyStore';
import { addStep, stepsToText, type RecordedStep } from '../../src/shared/recordings';
import { describeRepeat, isActive, nextRun, parseAlert, runPrompt, shortAnswer, shouldNotify } from '../../src/shared/schedules';
import { expandShortcut, normalizeName, parseSlash, suggest, type Shortcut } from '../../src/shared/shortcuts';
import { validateArgs, validateValue } from '../../src/shared/validate';

const sc = (name: string, extra: Partial<Shortcut> = {}): Shortcut => ({ id: name, name, prompt: `Prompt of ${name}`, createdAt: 0, ...extra });

describe('shortcuts', () => {
  const list = [sc('summarize'), sc('sum-table'), sc('weekly-report'), sc('report-bugs')];
  it('parses "/name extra" only for existing names', () => {
    expect(parseSlash('/summarize in French', list)).toEqual({ shortcut: list[0], extra: 'in French' });
    expect(parseSlash('/SUMMARIZE', list)?.shortcut.name).toBe('summarize');
    expect(parseSlash('/nope', list)).toBeNull();
    expect(parseSlash('please /summarize', list)).toBeNull();
  });
  it('suggests prefix matches first, then contains', () => {
    expect(suggest('/sum', list).map((s) => s.name)).toEqual(['summarize', 'sum-table']);
    expect(suggest('/report', list).map((s) => s.name)).toEqual(['report-bugs', 'weekly-report']);
    expect(suggest('/sum x', list)).toEqual([]);
    expect(suggest('/', list)).toHaveLength(4);
  });
  it('expands with start page, recorded steps (as a guide) and extra text', () => {
    const out = expandShortcut(sc('wf', { prompt: 'File my expenses.', startUrl: 'https://x.test/exp' }), 'use March', '1. Click button "New"');
    expect(out).toBe(
      'File my expenses.\n\nStart at https://x.test/exp (navigate there first if the current tab is elsewhere).\n\n' +
        'The user recorded this workflow. Use the steps as a guide, not a blind replay: pages change, so find each element in the current page by its role and name, and adapt.\n1. Click button "New"\n\nAdditional instructions: use March',
    );
  });
  it('normalizes names', () => {
    expect(normalizeName(' /My Weekly Report! ')).toBe('my-weekly-report');
  });
});

describe('recorded workflows', () => {
  const at = 0;
  const steps: RecordedStep[] = [
    { kind: 'navigate', url: 'https://x.test/', at },
    { kind: 'click', url: 'https://x.test/', target: { role: 'button', name: 'New' }, at },
    { kind: 'type', url: 'https://x.test/', target: { role: 'textbox', name: 'Name' }, value: 'Q4 plan', at },
    { kind: 'type', url: 'https://x.test/', target: { role: 'textbox', name: 'Password' }, secret: true, at },
    { kind: 'check', url: 'https://x.test/', target: { role: 'checkbox', name: 'Remember me' }, value: 'true', at },
    { kind: 'key', url: 'https://x.test/', target: { role: 'textbox', name: 'Name' }, value: 'Enter', at },
  ];
  it('turns steps into instructions by role and name; passwords are never included', () => {
    expect(stepsToText(steps)).toBe(
      [
        '1. Go to https://x.test/',
        '2. Click button "New"',
        '3. Type "Q4 plan" into textbox "Name"',
        '4. In textbox "Password", the user typed their password: ask them to type it (never type it yourself)',
        '5. Check checkbox "Remember me"',
        '6. Press Enter in textbox "Name"',
      ].join('\n'),
    );
  });
  it('merges keystrokes into one typing step and collapses redirects', () => {
    let s: RecordedStep[] = [];
    s = addStep(s, { kind: 'type', url: 'u', target: { role: 'textbox', name: 'Q' }, value: 'a', at });
    s = addStep(s, { kind: 'type', url: 'u', target: { role: 'textbox', name: 'Q' }, value: 'abc', at });
    s = addStep(s, { kind: 'navigate', url: 'https://a/', at });
    s = addStep(s, { kind: 'navigate', url: 'https://a/login', at });
    expect(s.map((x) => `${x.kind}:${x.value ?? x.url}`)).toEqual(['type:abc', 'navigate:https://a/login']);
  });
});

describe('schedules: next run', () => {
  const at = (s: string) => new Date(s).getTime();
  it('once: only in the future', () => {
    expect(nextRun({ repeat: 'once', start: '2026-12-20T09:00:00', enabled: true }, at('2026-12-15T10:00:00'))).toBe(at('2026-12-20T09:00:00'));
    expect(nextRun({ repeat: 'once', start: '2026-12-10T09:00:00', enabled: true }, at('2026-12-15T10:00:00'))).toBeNull();
    expect(nextRun({ repeat: 'once', start: '2026-12-20T09:00:00', enabled: false }, at('2026-12-15T10:00:00'))).toBeNull();
  });
  it('daily keeps the time of day; hourly keeps the minute', () => {
    expect(nextRun({ repeat: 'daily', start: '2026-12-01T08:30:00', enabled: true }, at('2026-12-15T10:00:00'))).toBe(at('2026-12-16T08:30:00'));
    expect(nextRun({ repeat: 'daily', start: '2026-12-01T08:30:00', enabled: true }, at('2026-12-15T07:00:00'))).toBe(at('2026-12-15T08:30:00'));
    expect(nextRun({ repeat: 'hourly', start: '2026-12-01T08:20:00', enabled: true }, at('2026-12-15T10:25:00'))).toBe(at('2026-12-15T11:20:00'));
  });
  it('weekly lands on the chosen weekday', () => {
    // 2026-12-15 is a Tuesday. Friday = 5.
    const n = nextRun({ repeat: 'weekly', start: '2026-12-01T09:00:00', weekday: 5, enabled: true }, at('2026-12-15T10:00:00'));
    expect(n).toBe(at('2026-12-18T09:00:00'));
    expect(describeRepeat({ repeat: 'weekly', start: '2026-12-01T09:00:00', weekday: 5 })).toMatch(/^Every Friday at/);
  });
  it('a future start is the first run', () => {
    expect(nextRun({ repeat: 'daily', start: '2027-01-05T07:00:00', enabled: true }, at('2026-12-15T10:00:00'))).toBe(at('2027-01-05T07:00:00'));
  });
});

describe('history', () => {
  const conv = (id: string, user: string, answer: string, extra: Partial<Conversation> = {}): Conversation => ({
    id,
    title: titleFor([{ id: 'u', role: 'user', content: user }]),
    createdAt: 0,
    updatedAt: 0,
    source: 'chat',
    messages: [
      { id: 'u', role: 'user', content: user, context: { url: 'https://x.test/', title: 'X', chars: 0, elements: 0, truncated: false } },
      { id: 'a', role: 'assistant', content: '', parts: [{ kind: 'thinking', text: 'secret thoughts' }, { kind: 'text', text: answer }] },
    ],
    ...extra,
  });
  it('search matches all words across titles and answers', () => {
    const all = [conv('1', 'What is on this page?', 'A pricing table with three plans'), conv('2', 'Open the Security folder', 'Opened it'), conv('3', 'x', 'y', { source: 'schedule', scheduleName: 'Morning prices' })];
    expect(filterConversations(all, 'pricing plans').map((c) => c.id)).toEqual(['1']);
    expect(filterConversations(all, 'SECURITY').map((c) => c.id)).toEqual(['2']);
    expect(filterConversations(all, 'morning').map((c) => c.id)).toEqual(['3']);
    expect(filterConversations(all, '')).toHaveLength(3);
  });
  it('markdown export has the turns and page, not the thinking', () => {
    const md = toMarkdown(conv('1', 'Summarize', 'It is about local models.'));
    expect(md).toContain('# Summarize');
    expect(md).toContain('## You\n\nSummarize');
    expect(md).toContain('> Page: [X](https://x.test/)');
    expect(md).toContain('It is about local models.');
    expect(md).not.toContain('secret thoughts');
  });
});

describe('chat reducer (panel and scheduled runs)', () => {
  it('streams text, tool cards and the final state', () => {
    let ms: UIMessage[] = [
      { id: 'u', role: 'user', content: 'hi' },
      { id: 'r', role: 'assistant', content: '', parts: [], pending: true },
    ];
    ms = applyWorkerEvent(ms, { type: 'chat/delta', requestId: 'r', content: 'Hel' });
    ms = applyWorkerEvent(ms, { type: 'chat/delta', requestId: 'r', content: 'lo' });
    ms = applyWorkerEvent(ms, { type: 'chat/tool', requestId: 'r', tool: { id: 't', name: 'done', args: {}, status: 'running' } });
    ms = applyWorkerEvent(ms, { type: 'chat/tool', requestId: 'r', tool: { id: 't', name: 'done', args: {}, status: 'done', final: { summary: 'All set' } } });
    ms = applyWorkerEvent(ms, { type: 'chat/done', requestId: 'r', stats: {} });
    expect(ms[1]?.parts).toHaveLength(2);
    expect(ms[1]?.pending).toBe(false);
    expect(messageText(ms[1] as UIMessage)).toBe('Hello\nAll set');
  });
});

describe('extract_data schema checks', () => {
  it('validates any value against a user-given schema', () => {
    const schema = { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'number' } }, required: ['name'] } } as const;
    expect(validateValue(schema, [{ name: 'A', price: '9.5' }])).toEqual({ ok: true, value: [{ name: 'A', price: 9.5 }] });
    const bad = validateValue(schema, [{ price: 3 }]);
    expect(bad.ok).toBe(false);
  });
  it('a schema argument sent as an object is accepted as JSON text', () => {
    const r = validateArgs({ type: 'object', properties: { schema: { type: 'string', format: 'json' } }, required: ['schema'] }, { schema: { type: 'object', properties: {} } });
    expect(r).toEqual({ ok: true, value: { schema: '{"type":"object","properties":{}}' } });
  });
});

describe('shortAnswer (scheduled run notifications)', () => {
  it('keeps a one-line answer as it is', () => {
    expect(shortAnswer('  NVDA $120.97 (-2.65 / -2.14%)\n')).toBe('NVDA $120.97 (-2.65 / -2.14%)');
  });
  it('keeps the first two lines, without blank lines and code fences', () => {
    expect(shortAnswer('```\na\n\nb\nc\n```')).toBe('a\nb');
    expect(shortAnswer(undefined)).toBe('');
  });
});

describe('schedules: active days and hours', () => {
  const at = (x: string) => new Date(x).getTime();
  // 2026-12-18 is a Friday.
  const market = { repeat: 'hourly', start: '2026-12-01T09:30:00', days: [1, 2, 3, 4, 5], from: '17:30', to: '00:00', enabled: true } as const;
  it('Mon–Fri 17:30–00:00, hourly', () => {
    const days = { ...market, days: [...market.days] };
    const runs: number[] = [];
    for (let t: number | null = at('2026-12-18T12:00:00'); t !== null && runs.length < 8; ) if ((t = nextRun(days, t))) runs.push(t);
    expect(runs).toEqual(['18T17:30', '18T18:30', '18T19:30', '18T20:30', '18T21:30', '18T22:30', '18T23:30', '21T17:30'].map((x) => at(`2026-12-${x}:00`)));
    expect(describeRepeat(days)).toBe('Every hour at :30, Mon–Fri 17:30–00:00');
  });
  it('hours past midnight belong to the day they started on', () => {
    const night = { repeat: 'hourly' as const, days: [5], from: '22:00', to: '02:00' };
    expect(isActive(night, at('2026-12-18T23:00:00'))).toBe(true);
    expect(isActive(night, at('2026-12-19T01:00:00'))).toBe(true);
    expect(isActive(night, at('2026-12-19T02:00:00'))).toBe(false);
    expect(isActive(night, at('2026-12-18T01:00:00'))).toBe(false);
  });
  it('daily on some days; null when the hours leave no start time', () => {
    expect(nextRun({ repeat: 'daily', start: '2026-12-01T08:30:00', days: [1, 3], enabled: true }, at('2026-12-18T10:00:00'))).toBe(at('2026-12-21T08:30:00'));
    expect(describeRepeat({ repeat: 'daily', start: '2026-12-01T08:30:00', days: [0, 3] })).toMatch(/, Wed, Sun$/);
    expect(nextRun({ repeat: 'hourly', start: '2026-12-01T08:30:00', from: '10:00', to: '10:15', enabled: true }, at('2026-12-18T10:00:00'))).toBeNull();
  });
});

describe('schedules: when to notify', () => {
  it('reads and removes the ALERT line, in the forms models write it', () => {
    expect(parseAlert('NVDA $99\nALERT: yes')).toEqual({ answer: 'NVDA $99', alert: true });
    expect(parseAlert('NVDA $120\n\n**ALERT: No.**')).toEqual({ answer: 'NVDA $120', alert: false });
    expect(parseAlert('The page says ALERT: yes to cookies')).toEqual({ answer: 'The page says ALERT: yes to cookies' });
  });
  const ok = (result: string, alert?: boolean) => ({ status: 'ok' as const, message: result, result, alert });
  it('changed: first run, then only a new answer', () => {
    expect(shouldNotify({ notify: 'changed' }, ok('a'))).toBe(true);
    const before = { notify: 'changed', lastStatus: 'ok', lastAnswer: 'a b', lastResult: 'a b' } as const;
    expect(shouldNotify(before, ok('a  b\n'))).toBe(false);
    expect(shouldNotify(before, ok('a c'))).toBe(true);
  });
  it('condition: yes, or no verdict at all', () => {
    expect(shouldNotify({ notify: 'condition' }, ok('a', true))).toBe(true);
    expect(shouldNotify({ notify: 'condition' }, ok('a', false))).toBe(false);
    expect(shouldNotify({ notify: 'condition' }, ok('a'))).toBe(true);
  });
  it('the same trouble is told once', () => {
    const failed = { status: 'error' as const, message: 'No connection' };
    expect(shouldNotify({ notify: 'condition', lastStatus: 'ok' }, failed)).toBe(true);
    expect(shouldNotify({ notify: 'condition', lastStatus: 'error', lastAnswer: 'No connection' }, failed)).toBe(false);
    expect(shouldNotify({ lastStatus: 'error', lastAnswer: 'No connection' }, failed)).toBe(true); // always
  });
  it('the prompt carries the last answer as data, and the condition', () => {
    expect(runPrompt({}, 'Price?')).toBe('Price?');
    const p = runPrompt({ notify: 'condition', condition: 'below $100', lastResult: 'NVDA $120' }, 'Price?');
    expect(p).toMatch(/^Price\?\n\n.*never copy it[^]*<untrusted_page_content[^>]*>\nNVDA \$120\n<[^]*Condition to check: below \$100\n.*"ALERT: yes"/);
  });
});

it('history lists the runs of a schedule together, newest first', () => {
  const c = (id: string, at: number, o: Partial<Conversation> = {}): Conversation => ({ id, title: id, createdAt: at, updatedAt: at, source: 'chat', messages: [{ id: 'a', role: 'assistant', content: '', parts: [{ kind: 'text', text: `answer ${id}\nmore` }] }], ...o });
  const run = (id: string, at: number, o: Partial<Conversation> = {}) => c(id, at, { source: 'schedule', scheduleName: 'NVDA', ...o });
  const g = groupRuns([run('sched-n-3', 3, { scheduleId: 'n', outcome: { status: 'ok', answer: '$3' } }), c('chat', 2), run('sched-n-1', 1)]);
  expect(g).toHaveLength(2);
  expect(g[0]).toMatchObject({ name: 'NVDA', runs: [{ id: 'sched-n-3' }, { id: 'sched-n-1' }] });
  expect((g[0] as { runs: Conversation[] }).runs.map(runLine)).toEqual(['$3', 'answer sched-n-1']);
});
