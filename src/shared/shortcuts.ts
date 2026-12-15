/** "/" shortcuts: saved prompts, optionally with a recorded workflow as a guide. */
export interface Shortcut {
  id: string;
  /** Command name without the slash: letters, digits, - and _. */
  name: string;
  prompt: string;
  description?: string;
  /** Recorded workflow to follow as a guide (recordings in IndexedDB). */
  recordingId?: string;
  /** Where the workflow starts. */
  startUrl?: string;
  createdAt: number;
}

const KEY = 'shortcuts';

export const SHORTCUT_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export function normalizeName(raw: string): string {
  return raw
    .trim()
    .replace(/^\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export async function getShortcuts(): Promise<Shortcut[]> {
  const r = await chrome.storage.local.get(KEY);
  return (r[KEY] as Shortcut[] | undefined) ?? [];
}

export async function saveShortcuts(list: Shortcut[]): Promise<void> {
  await chrome.storage.local.set({ [KEY]: list });
}

/** Add or replace (by id); names must be unique. */
export async function upsertShortcut(s: Shortcut): Promise<void> {
  if (!SHORTCUT_NAME.test(s.name)) throw new Error('Use letters, digits, - or _ for the name (max 40).');
  const list = await getShortcuts();
  if (list.some((x) => x.name === s.name && x.id !== s.id)) throw new Error(`/${s.name} already exists.`);
  const i = list.findIndex((x) => x.id === s.id);
  await saveShortcuts(i >= 0 ? list.map((x, j) => (j === i ? s : x)) : [...list, s]);
}

export async function deleteShortcut(id: string): Promise<void> {
  await saveShortcuts((await getShortcuts()).filter((s) => s.id !== id));
}

export function onShortcutsChanged(fn: (list: Shortcut[]) => void): () => void {
  const l = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && c[KEY]) fn((c[KEY].newValue as Shortcut[] | undefined) ?? []);
  };
  chrome.storage.onChanged.addListener(l);
  return () => chrome.storage.onChanged.removeListener(l);
}

/** "/name rest of text" → the shortcut and the extra text, if the name exists. */
export function parseSlash(text: string, list: readonly Shortcut[]): { shortcut: Shortcut; extra: string } | null {
  const m = /^\/([a-z0-9_-]+)(?:\s+([^]*))?$/i.exec(text.trim());
  if (!m) return null;
  const shortcut = list.find((s) => s.name === m[1]?.toLowerCase());
  return shortcut ? { shortcut, extra: (m[2] ?? '').trim() } : null;
}

/** Shortcuts matching what's typed after "/", for autocomplete (prefix first, then contains). */
export function suggest(text: string, list: readonly Shortcut[]): Shortcut[] {
  const m = /^\/([a-z0-9_-]*)$/i.exec(text);
  if (!m) return [];
  const q = (m[1] ?? '').toLowerCase();
  const pre = list.filter((s) => s.name.startsWith(q));
  const mid = list.filter((s) => !s.name.startsWith(q) && s.name.includes(q));
  return [...pre, ...mid].slice(0, 8);
}

/** The prompt the agent gets for a shortcut (+ recorded steps as a guide, + extra text). */
export function expandShortcut(s: Shortcut, extra: string, steps?: string): string {
  const parts = [s.prompt.trim()];
  if (s.startUrl) parts.push(`Start at ${s.startUrl} (navigate there first if the current tab is elsewhere).`);
  if (steps) {
    parts.push(
      `The user recorded this workflow. Use the steps as a guide, not a blind replay: pages change, so find each element in the current page by its role and name, and adapt.\n${steps}`,
    );
  }
  if (extra) parts.push(`Additional instructions: ${extra}`);
  return parts.join('\n\n');
}
