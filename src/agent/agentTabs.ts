import { CdpSession } from '../background/cdp';
import { createActionDriver, type ActionDriver, type DriverOptions, type OpenedTab } from '../background/actions';
import { markAgentTab } from '../background/agentMarker';
import { createPageDriver } from '../background/page';
import { WebHandError } from '../shared/errors';
import type { AgentTab, AgentTabs, ClosedTabs, PageDriver } from '../tools/types';
import { closeTabs, getRecord, GROUP_TITLE, liveTasks, markGrouped, ownedTabs, recordTab, webhandGroups, type OwnedTab } from './tabRegistry';

export interface TabDrivers {
  page: PageDriver;
  act: ActionDriver;
}

export interface AgentTabOptions {
  maxWidth: number;
  driver: Omit<DriverOptions, 'onNewTab'>;
  /** Who is asking: recorded on every tab it opens. */
  task: { id: string; title: string };
  /** Unattended run: its own group, and no access to tabs of other tasks or the user's. */
  isolated?: boolean;
}

/**
 * One task's view of WebHand's tabs: the tab it started on and everything in the WebHand tab
 * group (tabs it opened, tabs its actions opened, and those of earlier tasks). Holds no list
 * of its own: tabRegistry asks Chrome each time. Tools can only ever reach these tabs.
 */
export class AgentTabSet implements AgentTabs {
  current: number;
  /** Tabs this task's actions and calls have opened so far. */
  opened = 0;
  private readonly drivers = new Map<number, TabDrivers>();
  private ready: Promise<void> | undefined;
  /** The user's tab behind this task. */
  private origin: number;
  private grouped = false;
  /** isolated: the group this task made. */
  private ownGroup: number | undefined;
  /** Tabs currently showing the badge + glow. */
  private readonly marked = new Set<number>();

  constructor(
    private readonly start: number,
    private readonly opts: AgentTabOptions,
  ) {
    this.current = start;
    this.origin = start;
    liveTasks.add(opts.task.id);
  }

  /** Record the starting tab as the user's, unless WebHand itself opened it in an earlier task. */
  private init(): Promise<void> {
    return (this.ready ??= (async () => {
      const rec = await getRecord(this.start);
      const mine = rec?.role === 'opened' && (await ownedTabs()).some((t) => t.id === this.start);
      if (mine) this.origin = rec.origin ?? this.start;
      else if (rec?.role !== 'original') await recordTab(this.start, { role: 'original', taskId: this.opts.task.id, task: this.opts.task.title, grouped: false });
    })());
  }

  private async scope(): Promise<OwnedTab[]> {
    await this.init();
    const tabs = await ownedTabs([this.start]);
    return this.opts.isolated ? tabs.filter((t) => t.id === this.start || t.record?.taskId === this.opts.task.id) : tabs;
  }

  private view(t: OwnedTab): AgentTab {
    return { id: t.id, title: t.title, url: t.url, current: t.id === this.current, owner: t.role, thisTask: t.record?.taskId === this.opts.task.id, ...(t.record ? { task: t.record.task } : {}) };
  }

  drv(id = this.current): TabDrivers {
    let d = this.drivers.get(id);
    if (!d) {
      d = {
        page: createPageDriver(id, { maxWidth: this.opts.maxWidth }),
        act: createActionDriver(id, { ...this.opts.driver, onNewTab: (t) => this.adopt(t) }),
      };
      this.drivers.set(id, d);
    }
    return d;
  }

  /** A tab this task opened, directly or through an action: record it, then group it. */
  async adopt(t: Pick<OpenedTab, 'id'>): Promise<void> {
    await this.init();
    this.opened++;
    await recordTab(t.id, { role: 'opened', taskId: this.opts.task.id, task: this.opts.task.title, grouped: false, origin: this.origin });
    await this.group(t.id);
  }

  private async group(id: number): Promise<void> {
    // A tab that window.open() just created can refuse grouping for a moment: retry briefly.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (await this.tryGroup(id, attempt === 3)) return;
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }

  private async tryGroup(id: number, last: boolean): Promise<boolean> {
    try {
      const tab = await chrome.tabs.get(id);
      const groups = await webhandGroups();
      const existing = groups.find((g) => (this.opts.isolated ? g.id === this.ownGroup : g.windowId === tab.windowId));
      // The user's starting tab joins too, unless it is in a group of their own.
      const start = await chrome.tabs.get(this.origin).catch(() => null);
      const ids: [number, ...number[]] = start?.id !== undefined && start.id !== id && start.windowId === tab.windowId && start.groupId === -1 ? [start.id, id] : [id];
      // windowId matters: the default is the last-focused window, which may be a popup.
      const groupId = await chrome.tabs.group(existing ? { groupId: existing.id, tabIds: ids } : { tabIds: ids, createProperties: { windowId: tab.windowId } });
      if (!existing) await chrome.tabGroups.update(groupId, { title: GROUP_TITLE, color: 'purple' }).catch(() => {});
      this.ownGroup = groupId;
      this.grouped = true;
      await markGrouped(groupId, ids);
      return true;
    } catch (err) {
      // Popups and other non-normal windows can't be grouped; the tab is still recorded.
      if (last) console.warn('[WebHand] could not group tabs:', err instanceof Error ? err.message : err);
      return false;
    }
  }

  /** Badge + glow on the tab the agent is acting in; the first time, also its tab group. */
  async mark(id = this.current): Promise<void> {
    if (this.marked.has(id)) return;
    this.marked.add(id);
    await markAgentTab(id, true);
    if (this.grouped) return;
    await this.init();
    const t = await chrome.tabs.get(id).catch(() => null);
    if (t?.groupId === -1) await this.group(id);
  }

  /** Every tab this task has worked in. */
  used(): { id: number; act: ActionDriver }[] {
    return [...this.drivers].map(([id, d]) => ({ id, act: d.act }));
  }

  async waitForLoad(tabId: number): Promise<void> {
    const until = Date.now() + 15_000;
    while (Date.now() < until) {
      const t = await chrome.tabs.get(tabId).catch(() => null);
      if (!t || t.status === 'complete') return;
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  async list(): Promise<AgentTab[]> {
    return (await this.scope()).map((t) => this.view(t));
  }

  async switchTo(tabId: number): Promise<PageDriver> {
    const tabs = await this.list();
    if (!tabs.some((t) => t.id === tabId)) {
      throw new WebHandError({ code: 'NO_TAB', message: `Tab ${tabId} is not one of your tabs. Your tabs: ${tabs.map((t) => `${t.id} ("${t.title}")`).join(', ')}.` });
    }
    const wasMarked = this.marked.has(this.current);
    if (wasMarked) {
      this.marked.delete(this.current);
      await markAgentTab(this.current, false);
    }
    this.current = tabId;
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    if (wasMarked) await this.mark(tabId);
    return this.drv(tabId).page;
  }

  private reminded = false;
  remindSameSite(): boolean {
    const first = !this.reminded;
    this.reminded = true;
    return first;
  }

  async open(url: string, active: boolean): Promise<AgentTab> {
    const from = await chrome.tabs.get(this.current).catch(() => null);
    const t = await chrome.tabs.create({ url, active, ...(from ? { windowId: from.windowId, index: from.index + 1, openerTabId: from.id } : {}) });
    if (t.id === undefined) throw new WebHandError({ code: 'NO_TAB', message: 'Chrome did not open the tab.' });
    await this.adopt({ id: t.id });
    return { id: t.id, title: t.title ?? '', url: t.pendingUrl ?? url, current: false, owner: 'opened', thisTask: true, task: this.opts.task.title };
  }

  async close(tabId: number): Promise<void> {
    const t = (await this.scope()).find((x) => x.id === tabId);
    if (!t) throw new WebHandError({ code: 'NO_TAB', message: `Tab ${tabId} is not one of your tabs, so it can't be closed.` });
    if (t.role === 'original') throw new WebHandError({ code: 'NO_TAB', message: "That is the user's own tab, where the task started; it stays open." });
    if (this.inUse(t)) throw new WebHandError({ code: 'NO_TAB', message: 'Another running task is using that tab; it stays open.' });
    const { stillOpen } = await this.closeNow([t]);
    if (stillOpen.length) throw new WebHandError({ code: 'UNKNOWN', message: `Tab ${tabId} is STILL OPEN: Chrome did not close it. The page may be asking the user to confirm leaving.` });
  }

  async closeAll({ keepOriginal, includeUnrecorded }: { keepOriginal: boolean; includeUnrecorded: boolean }): Promise<ClosedTabs> {
    const tabs = await this.scope();
    const wanted = tabs.filter((t) => !this.inUse(t) && (t.role === 'opened' || (t.role === 'unknown' && includeUnrecorded) || (t.role === 'original' && !keepOriginal)));
    const { closed, stillOpen } = await this.closeNow(wanted);
    const pick = (ids: number[]) => tabs.filter((t) => ids.includes(t.id)).map((t) => this.view(t));
    return { closed: pick(closed), failed: pick(stillOpen), kept: tabs.filter((t) => !wanted.includes(t)).map((t) => this.view(t)) };
  }

  private inUse(t: OwnedTab): boolean {
    return t.role === 'opened' && t.record !== undefined && t.record.taskId !== this.opts.task.id && liveTasks.has(t.record.taskId);
  }

  private async closeNow(tabs: OwnedTab[]): Promise<{ closed: number[]; stillOpen: number[] }> {
    const wasActive = (await chrome.tabs.get(this.current).catch(() => null))?.active === true;
    for (const t of tabs) {
      await this.drivers.get(t.id)?.act.dispose().catch(() => {});
      this.drivers.delete(t.id);
      this.marked.delete(t.id);
    }
    const res = await closeTabs(tabs.map((t) => t.id));
    const gone = tabs.find((t) => t.id === this.current && res.closed.includes(t.id));
    if (gone) {
      // Back to the user's tab the closed one came from, else any tab that is left.
      const left = await this.scope();
      const next = left.find((t) => t.id === gone.record?.origin) ?? left.find((t) => t.role === 'original') ?? left[0];
      if (next) {
        this.current = next.id;
        if (wasActive) await chrome.tabs.update(next.id, { active: true }).catch(() => {});
      }
    }
    return res;
  }

  /** End of task: glow and cursor off, debugger detached everywhere. The tabs stay open. */
  async dispose(): Promise<void> {
    for (const [id, d] of this.drivers) {
      const marked = this.marked.has(id);
      // With a dialog open the page can't answer: this then runs when the dialog is closed.
      await d.act
        .dispose(async () => {
          await d.act.hideCursor().catch(() => {});
          await d.page.clearHighlight().catch(() => {});
          // resize_window lasts for the task only.
          const s = CdpSession.get(id);
          if (s.emulating && s.attached) {
            await s.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
            await s.send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
            s.emulating = false;
          }
          if (marked) await markAgentTab(id, false);
        })
        .catch(() => {});
    }
    this.marked.clear();
    liveTasks.delete(this.opts.task.id);
  }
}
