/**
 * Which tabs belong to WebHand. The truth is Chrome's own "WebHand" tab group, queried every
 * time. Local storage adds what Chrome doesn't know: which tab is the user's, and which task
 * opened each of the others. It outlives an extension reload and a browser restart; the
 * records are checked against the open tabs the first time they are read after either.
 *
 * A tab is only ever treated as "opened by WebHand" if there is a record of it. A tab that is
 * in the group without a record (the user dragged it in, or it couldn't be recognised after a
 * restart) is "unknown" and is never closed without asking.
 */
import { rematch, revalidate, tabUrl, type Registry } from './tabMatch';

const KEY = 'agent/tabs';
/** In session storage, which a reload and a restart both empty: the records were checked. */
const CHECKED = 'agent/tabsChecked';
export const GROUP_TITLE = 'WebHand';

export interface TabRecord {
  role: 'original' | 'opened';
  /** The task that opened it (or, for an original, first worked in it). */
  taskId: string;
  /** What the user asked for in that task, shortened. */
  task: string;
  /** It joined the WebHand group. If it has left since, the user took it out: it's theirs. */
  grouped: boolean;
  /** opened: the user's tab the task started from. */
  origin?: number;
  /** Its last address, to find it again after a restart. Never stored for incognito tabs. */
  url?: string;
}

export interface OwnedTab {
  id: number;
  windowId: number;
  title: string;
  url: string;
  role: TabRecord['role'] | 'unknown';
  record?: TabRecord;
}

/** Tasks running now. In memory on purpose: a task can't outlive its worker. */
export const liveTasks = new Set<string>();

const read = async (): Promise<Registry> => ((await chrome.storage.local.get(KEY))[KEY] as Registry | undefined) ?? { groups: [], tabs: {} };

let checked: Promise<void> | undefined;
/** Once per reload or restart, before anything uses the records. */
function check(): Promise<void> {
  return (checked ??= (async () => {
    if ((await chrome.storage.session.get(CHECKED))[CHECKED]) return;
    const [reg, tabs, groups] = await Promise.all([read(), chrome.tabs.query({}), chrome.tabGroups.query({})]);
    const now = Date.now();
    const valid = revalidate(reg, tabs, groups, GROUP_TITLE, now);
    await chrome.storage.local.set({ [KEY]: rematch(valid, tabs, new Set(valid.groups), now) });
    await chrome.storage.session.set({ [CHECKED]: true });
  })());
}

async function load(): Promise<Registry> {
  await check();
  return read();
}

/** Tabs may come back a while after Chrome starts: look again for the ones still missing. */
async function findLost(): Promise<void> {
  if (!(await load()).lost?.length) return;
  const [tabs, groups] = await Promise.all([chrome.tabs.query({}), webhandGroups()]);
  await update((r) => void Object.assign(r, rematch(r, tabs, new Set(groups.map((g) => g.id)), Date.now())));
}

let queue: Promise<unknown> = Promise.resolve();
/** Read-modify-write, one at a time. */
function update(fn: (r: Registry) => void): Promise<void> {
  const next = queue.then(async () => {
    const r = await load();
    fn(r);
    await chrome.storage.local.set({ [KEY]: r });
  });
  queue = next.catch(() => {});
  return next;
}

export async function recordTab(id: number, rec: TabRecord): Promise<void> {
  const tab = await chrome.tabs.get(id).catch(() => null);
  const url = tab && !tab.incognito ? tabUrl(tab) : '';
  await update((r) => void (r.tabs[id] = { ...rec, ...(url ? { url } : {}) }));
}
export const getRecord = async (id: number): Promise<TabRecord | undefined> => (await load()).tabs[id];

export const markGrouped = (groupId: number, ids: number[]) =>
  update((r) => {
    if (!r.groups.includes(groupId)) r.groups.push(groupId);
    for (const id of ids) {
      const rec = r.tabs[id];
      if (rec) rec.grouped = true;
    }
  });

/** Every WebHand group that exists now: ones we made, plus any with our title. */
export async function webhandGroups(): Promise<chrome.tabGroups.TabGroup[]> {
  const { groups } = await load();
  return (await chrome.tabGroups.query({})).filter((g) => groups.includes(g.id) || g.title === GROUP_TITLE);
}

const byPosition = (a: chrome.tabs.Tab, b: chrome.tabs.Tab) => a.windowId - b.windowId || a.index - b.index;

/**
 * Every tab in the WebHand groups, plus recorded tabs that couldn't be grouped (popups, or a
 * user's tab that sits in a group of their own). `also`: tabs to include in any case.
 */
export async function ownedTabs(also: number[] = []): Promise<OwnedTab[]> {
  await findLost();
  const [reg, groups, all] = await Promise.all([load(), webhandGroups(), chrome.tabs.query({})]);
  const groupIds = new Set(groups.map((g) => g.id));
  const open = all.filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined).sort(byPosition);
  const inGroup = (t: chrome.tabs.Tab) => groupIds.has(t.groupId);
  const isOpened = (t: chrome.tabs.Tab & { id: number }) => {
    const rec = reg.tabs[t.id];
    return rec?.role === 'opened' && (inGroup(t) || !rec.grouped);
  };
  const origins = new Set(open.filter(isOpened).map((t) => reg.tabs[t.id]?.origin));
  return open
    .filter((t) => {
      const rec = reg.tabs[t.id];
      return inGroup(t) || isOpened(t) || also.includes(t.id) || (rec?.role === 'original' && !rec.grouped && origins.has(t.id));
    })
    .map((t) => {
      const record = reg.tabs[t.id];
      return { id: t.id, windowId: t.windowId, title: t.title ?? '', url: t.url || t.pendingUrl || '', role: record?.role ?? 'unknown', ...(record ? { record } : {}) };
    });
}

/** Tabs this task opened that are still open. */
export const tabsOpenedBy = async (taskId: string): Promise<OwnedTab[]> =>
  (await ownedTabs()).filter((t) => t.role === 'opened' && t.record?.taskId === taskId);

/** Close tabs and report what really happened: a page's "Leave site?" prompt can keep one open. */
export async function closeTabs(ids: number[]): Promise<{ closed: number[]; stillOpen: number[] }> {
  const before = await chrome.tabs.query({});
  const targets = new Set(ids.filter((id) => before.some((t) => t.id === id)));
  // Closing a window's last tab closes the window, and the side panel with it.
  for (const windowId of new Set(before.filter((t) => targets.has(t.id ?? -1)).map((t) => t.windowId))) {
    if (!before.every((t) => t.windowId !== windowId || targets.has(t.id ?? -1))) continue;
    const win = await chrome.windows.get(windowId).catch(() => null);
    if (win?.type === 'normal') await chrome.tabs.create({ windowId, active: false });
  }
  for (const id of targets) void chrome.tabs.remove(id).catch(() => {});
  const until = Date.now() + 3000;
  let stillOpen = [...targets];
  while (stillOpen.length) {
    const now = new Set((await chrome.tabs.query({})).map((t) => t.id));
    stillOpen = stillOpen.filter((id) => now.has(id));
    if (!stillOpen.length || Date.now() > until) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  return { closed: [...targets].filter((id) => !stillOpen.includes(id)), stillOpen };
}

/** Keep the records in step with Chrome. Call once, when the worker starts. */
export function watchTabs(): void {
  void check();
  chrome.tabs.onRemoved.addListener((id, { isWindowClosing }) => {
    void getRecord(id).then(
      (rec) =>
        rec &&
        update((r) => {
          // Quitting Chrome closes its windows too: keep the record in case the tab comes back.
          if (isWindowClosing && rec.url && rec.grouped) r.lost = [...(r.lost ?? []), { ...rec, id, at: Date.now() }];
          delete r.tabs[id];
        }),
    );
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Restored tabs arrive one by one: look once they have settled, so duplicates are seen together. */
  const lookAgain = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void findLost(), 500);
  };
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (change.url === undefined && change.groupId === undefined) return;
    void getRecord(id).then((rec) => {
      if (!rec) return lookAgain();
      if (change.url && !tab.incognito) void update((r) => void (r.tabs[id] && (r.tabs[id].url = change.url as string)));
    });
  });
  chrome.tabs.onCreated.addListener(lookAgain);
  chrome.tabGroups.onUpdated.addListener(lookAgain);
  // Memory Saver can swap a discarded tab for one with a new id.
  chrome.tabs.onReplaced.addListener((added, removed) => {
    void getRecord(removed).then(
      (rec) =>
        rec &&
        update((r) => {
          r.tabs[added] = rec;
          delete r.tabs[removed];
          for (const t of Object.values(r.tabs)) if (t.origin === removed) t.origin = added;
        }),
    );
  });
}
