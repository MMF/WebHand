/**
 * Puts tab records back on the right tabs after an extension reload or a browser restart.
 * A reload keeps tab ids; a restart gives every restored tab a new one, so those are found by
 * URL inside the WebHand group. Pure, so every case can be tested.
 *
 * When in doubt a record is NOT matched: the tab then counts as "unknown" and is only closed
 * after asking, while a wrong match could close a tab of the user's.
 */
import type { TabRecord } from './tabRegistry';

/** A record whose tab is gone for now: Chrome quit, or its window closed. */
export interface LostRecord extends TabRecord {
  id: number;
  at: number;
}

export interface Registry {
  /** WebHand groups by id, so a group the user renames is still recognised. */
  groups: number[];
  tabs: Record<string, TabRecord>;
  /** Waiting for their tab to come back: Chrome restores tabs a moment after it starts. */
  lost?: LostRecord[];
}

export type MatchTab = Pick<chrome.tabs.Tab, 'id' | 'url' | 'pendingUrl' | 'groupId' | 'incognito'>;

/** How long after a restart (or a closed window) a returning tab is still recognised. */
export const LOST_MS = 5 * 60_000;

export const tabUrl = (t: Pick<MatchTab, 'url' | 'pendingUrl'>): string => t.url || t.pendingUrl || '';

/**
 * First look after a reload or restart: nothing stored can be taken on trust, as an id may
 * belong to another tab now. Records whose tab is still there with the same URL stay; the
 * others wait in `lost`.
 */
export function revalidate(reg: Registry, tabs: readonly MatchTab[], groups: readonly { id: number; title?: string | undefined }[], title: string, now: number): Registry {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const out: Registry = { groups: [], tabs: {}, lost: (reg.lost ?? []).map((r) => ({ ...r, at: now })) };
  for (const [key, rec] of Object.entries(reg.tabs)) {
    const tab = byId.get(Number(key));
    if (tab && rec.url && tabUrl(tab) === rec.url) out.tabs[key] = rec;
    else out.lost?.push({ ...rec, id: Number(key), at: now });
  }
  // A group without our title is ours only if a tab we still know is in it.
  const ours = new Set(Object.entries(out.tabs).flatMap(([id, r]) => (r.grouped ? [byId.get(Number(id))?.groupId] : [])));
  out.groups = groups.filter((g) => g.title === title || (reg.groups.includes(g.id) && ours.has(g.id))).map((g) => g.id);
  return out;
}

/** Give lost records back to restored tabs: same URL, in a WebHand group, and no doubt which. */
export function rematch(reg: Registry, tabs: readonly MatchTab[], groupIds: ReadonlySet<number>, now: number): Registry {
  const lost = (reg.lost ?? []).filter((r) => now - r.at < LOST_MS);
  const out: Registry = { groups: reg.groups, tabs: { ...reg.tabs }, lost: [] };
  const newIds = new Map<number, number>();
  for (const url of new Set(lost.map((r) => r.url))) {
    const records = lost.filter((r) => r.url === url);
    const free = tabs.filter((t) => t.id !== undefined && !out.tabs[t.id] && groupIds.has(t.groupId) && tabUrl(t) === url);
    const sameRole = records.every((r) => r.role === records[0]?.role);
    // More tabs than records, or the user's own tab among them: no way to tell which is which.
    const clear = Boolean(url) && records.every((r) => r.grouped) && free.length <= records.length && sameRole;
    records.forEach((r, i) => {
      const tab = clear ? free[i] : undefined;
      if (tab?.id === undefined) return void out.lost?.push(r);
      const { id, at: _at, ...rec } = r;
      out.tabs[tab.id] = rec;
      newIds.set(id, tab.id);
    });
  }
  for (const [key, r] of Object.entries(out.tabs)) {
    const origin = r.origin === undefined ? undefined : newIds.get(r.origin);
    if (origin !== undefined) out.tabs[key] = { ...r, origin };
  }
  return out;
}
