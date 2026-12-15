import type { PageState } from '../shared/pageProtocol';

/** Lines that differ only by scroll position or focus aren't real changes. */
const normalize = (line: string) =>
  line
    .replace(/ \(offscreen\)$/, '')
    .replace(/ focused\b/, '')
    .trim();

export function diffOutline(before: string, after: string): { added: string[]; removed: string[] } {
  const b = new Set(before.split('\n').map(normalize).filter(Boolean));
  const a = after.split('\n').map(normalize).filter(Boolean);
  const aSet = new Set(a);
  return { added: a.filter((l) => !b.has(l)), removed: [...b].filter((l) => !aSet.has(l)) };
}

const ITEM = /^\[\d+\] (row|listitem|treeitem|option|article|gridcell) "(.+)"/;

/** A list row's display name: its first segment with letters, without icons. */
export function itemName(label: string): string {
  const seg = label.split(' | ').find((x) => /\p{L}/u.test(x)) ?? label;
  return seg.replace(/^[^\p{L}\p{N}]+/u, '').trim();
}

/**
 * Items that appeared in lists (a new file row, a new message), and new status/alert text
 * (toasts like "Document created"). Rows that merely scrolled into view don't count.
 */
export function newContent(before: Observed, after: Observed, added: string[]): { items: string[]; messages: string[] } {
  const sameView = before.state.url === after.state.url && before.state.scroll === after.state.scroll;
  // Compare by item name, not whole line: inserting a row shifts other rows' details.
  const names = (outline: string) =>
    outline.split('\n').flatMap((l) => {
      const m = ITEM.exec(normalize(l));
      return m?.[2] ? [itemName(m[2])] : [];
    });
  const had = new Set(names(before.outline));
  const items = sameView ? [...new Set(names(after.outline).filter((n) => n && !had.has(n)))] : [];
  const addedSet = new Set(added);
  const messages: string[] = [];
  const lines = after.outline.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const m = /^(\s*)\[\d+\] (status|alert)\b(?: "(.+)")?/.exec(line);
    if (!m) continue;
    if (m[3] && addedSet.has(normalize(line))) messages.push(m[3]);
    const indent = m[1]?.length ?? 0;
    for (let j = i + 1; j < lines.length; j++) {
      const child = lines[j] ?? '';
      if ((/^\s*/.exec(child)?.[0].length ?? 0) <= indent) break;
      if (addedSet.has(normalize(child)) && !/^\s*\[\d+\]/.test(child)) messages.push(child.trim());
    }
  }
  return { items, messages: [...new Set(messages)] };
}

const EDITABLE_FOCUS = /^(textbox|searchbox|combobox|spinbutton|textarea|input)\b/;

export interface Observed {
  state: PageState;
  outline: string;
}

export interface Change {
  changed: boolean;
  /** Plain-language result for the model. */
  text: string;
}

/**
 * Compare page state before and after an action. The model gets told explicitly when
 * nothing changed, so it retries differently instead of repeating the same action.
 */
export function describeChange(before: Observed, after: Observed, extra: string[] = []): Change {
  const notes: string[] = [];
  if (after.state.pageId !== before.state.pageId || after.state.url !== before.state.url) {
    notes.push(`Navigated to ${after.state.url}${after.state.title ? ` ("${after.state.title}")` : ''}.`);
    // A new document: everything is new, and the outline that follows shows it.
    if (after.state.pageId !== before.state.pageId) return { changed: true, text: [...notes, ...extra].join('\n') };
  } else if (after.state.title !== before.state.title) {
    notes.push(`Page title changed to "${after.state.title}".`);
  }
  const { added, removed } = diffOutline(before.outline, after.outline);
  if (added.length || removed.length) {
    const fresh = newContent(before, after, added);
    if (fresh.items.length) notes.push(`New items: ${fresh.items.slice(0, 10).map((n) => `"${n}"`).join(', ')}${fresh.items.length > 10 ? ` (+${fresh.items.length - 10} more)` : ''}.`);
    if (fresh.messages.length) notes.push(`Message on the page: ${fresh.messages.map((m) => `"${m}"`).join('; ')}.`);
    notes.push(`Page content changed: ${added.length} lines added, ${removed.length} removed.`);
    const shown = added.slice(0, 8).map((l) => `  + ${l}`);
    if (shown.length) notes.push(`New on the page:\n${shown.join('\n')}${added.length > 8 ? `\n  … ${added.length - 8} more` : ''}`);
  }
  if (after.state.scroll !== before.state.scroll) notes.push(`Scroll position changed (${before.state.scroll} → ${after.state.scroll}).`);
  const focusMoved = Boolean(after.state.focused) && after.state.focused !== before.state.focused;
  // Clicking a button focuses it: that alone isn't a result. Focus landing in a text field is.
  const focusCounts = focusMoved && EDITABLE_FOCUS.test(after.state.focused);
  if (focusCounts) notes.push(`Focus is now on ${after.state.focused}.`);
  const changed = notes.length > 0;
  notes.push(...extra);
  if (!changed) {
    return {
      changed: false,
      text: ['NO VISIBLE CHANGE: the page looks the same as before this action.', ...extra, 'Do not repeat the same action. Check the ref, scroll the element into view, use find, or try a different element.'].join('\n'),
    };
  }
  return { changed: true, text: notes.join('\n') };
}
