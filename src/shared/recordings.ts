import { dbAll, dbDelete, dbGet, dbPut } from './db';

/** One semantic step of a recorded workflow: what was done to which element (role + name). */
export interface RecordedStep {
  kind: 'navigate' | 'click' | 'type' | 'select' | 'check' | 'key' | 'submit' | 'select-text';
  url: string;
  /** Target element, as role + accessible name (not coordinates). */
  target?: { role: string; name: string };
  /** Typed text / chosen option / key / selected text. Never a password. */
  value?: string;
  /** Typed into a password field: the value was not recorded. */
  secret?: boolean;
  at: number;
  /** Small JPEG data URL of the page at that moment. */
  thumb?: string;
}

export interface Recording {
  id: string;
  name: string;
  startUrl: string;
  createdAt: number;
  steps: RecordedStep[];
}

export const saveRecording = (r: Recording) => dbPut<Recording>('recordings', r);
export const getRecording = (id: string) => dbGet<Recording>('recordings', id);
export const deleteRecording = (id: string) => dbDelete('recordings', id);
export const listRecordings = async () => (await dbAll<Recording>('recordings')).sort((a, b) => b.createdAt - a.createdAt);

const q = (s: string) => `"${s.replace(/\s+/g, ' ').trim().slice(0, 120)}"`;

/** Steps as numbered instructions for the agent (and for the user to review). */
export function stepsToText(steps: readonly RecordedStep[]): string {
  const lines: string[] = [];
  let lastUrl = '';
  for (const s of steps) {
    const t = s.target ? `${s.target.role} ${q(s.target.name)}` : 'the page';
    let line: string;
    switch (s.kind) {
      case 'navigate':
        if (s.url === lastUrl) continue;
        line = `Go to ${s.url}`;
        break;
      case 'click':
        line = `Click ${t}`;
        break;
      case 'type':
        line = s.secret ? `In ${t}, the user typed their password: ask them to type it (never type it yourself)` : `Type ${q(s.value ?? '')} into ${t}`;
        break;
      case 'select':
        line = `Choose ${q(s.value ?? '')} in ${t}`;
        break;
      case 'check':
        line = `${s.value === 'false' ? 'Uncheck' : 'Check'} ${t}`;
        break;
      case 'key':
        line = `Press ${s.value ?? ''}${s.target ? ` in ${t}` : ''}`;
        break;
      case 'submit':
        line = `Submit the form${s.target?.name ? ` ${q(s.target.name)}` : ''}`;
        break;
      case 'select-text':
        line = `Select the text ${q(s.value ?? '')}`;
        break;
    }
    lastUrl = s.url;
    lines.push(line);
  }
  return lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
}

/** Merge noise: consecutive typing into the same field keeps the final value; drop duplicate navigations. */
export function addStep(steps: RecordedStep[], step: RecordedStep): RecordedStep[] {
  const last = steps.at(-1);
  const same = (a?: RecordedStep['target'], b?: RecordedStep['target']) => a?.role === b?.role && a?.name === b?.name;
  if (last && step.kind === 'type' && last.kind === 'type' && same(last.target, step.target)) return [...steps.slice(0, -1), { ...step, thumb: last.thumb ?? step.thumb }];
  if (last && step.kind === 'navigate' && last.kind === 'navigate') return [...steps.slice(0, -1), step];
  if (last && step.kind === 'navigate' && last.url === step.url) return steps;
  return [...steps, step];
}
