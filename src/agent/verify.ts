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
  } else if (after.state.title !== before.state.title) {
    notes.push(`Page title changed to "${after.state.title}".`);
  }
  const { added, removed } = diffOutline(before.outline, after.outline);
  if (added.length || removed.length) {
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
