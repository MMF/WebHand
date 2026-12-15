import { CdpSession } from '../background/cdp';
import { createActionDriver, type ActionDriver, type DriverOptions, type OpenedTab } from '../background/actions';
import { markAgentTab } from '../background/agentMarker';
import { createPageDriver } from '../background/page';
import { LocalPilotError } from '../shared/errors';
import type { AgentTab, AgentTabs, PageDriver } from '../tools/types';

export interface TabDrivers {
  page: PageDriver;
  act: ActionDriver;
}

/**
 * The tabs the agent may work in: the tab it started on, tabs its actions opened (window.open,
 * "Open in Word"…) and tabs it opened itself. New ones join a "LocalPilot" tab group so you
 * can see what it opened. Tools can only ever reach these tabs.
 */
export class AgentTabSet implements AgentTabs {
  readonly ids: number[] = [];
  current: number;
  private readonly drivers = new Map<number, TabDrivers>();
  private groupId: number | undefined;
  /** Tabs currently showing the badge + glow. */
  private readonly marked = new Set<number>();

  constructor(
    start: number,
    private readonly opts: { maxWidth: number; driver: Omit<DriverOptions, 'onNewTab'>; onChange?: () => void },
    known: number[] = [],
  ) {
    this.current = start;
    for (const id of [start, ...known]) if (!this.ids.includes(id)) this.ids.push(id);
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

  /** A tab one of our actions opened: it becomes one of the agent's tabs. */
  async adopt(t: OpenedTab): Promise<void> {
    if (!this.ids.includes(t.id)) this.ids.push(t.id);
    await this.group([t.id]);
    this.opts.onChange?.();
  }

  private async group(newIds: [number, ...number[]]): Promise<void> {
    // A tab that window.open() just created can refuse grouping for a moment: retry briefly.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (await this.tryGroup(newIds, attempt === 3)) return;
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }

  private async tryGroup(newIds: [number, ...number[]], last: boolean): Promise<boolean> {
    try {
      if (this.groupId === undefined) {
        const start = await chrome.tabs.get(this.ids[0] ?? this.current);
        if (start.groupId !== undefined && start.groupId !== -1) {
          // Already in one of the user's groups: join it rather than regrouping their tab.
          this.groupId = start.groupId;
          await chrome.tabs.group({ groupId: this.groupId, tabIds: newIds });
          return true;
        }
        // windowId matters: the default is the last-focused window, which may be a popup.
        const ids = [...new Set([start.id ?? this.current, ...newIds])] as [number, ...number[]];
        this.groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: start.windowId } });
        await chrome.tabGroups?.update(this.groupId, { title: 'LocalPilot', color: 'purple' }).catch(() => {});
      } else {
        await chrome.tabs.group({ groupId: this.groupId, tabIds: newIds });
      }
      return true;
    } catch (err) {
      // Popups and other non-normal windows can't be grouped; the tab is still tracked.
      if (last) console.warn('[LocalPilot] could not group tabs:', err instanceof Error ? err.message : err);
      return false;
    }
  }

  /** Badge + glow on the tab the agent is acting in; the first time, also its tab group. */
  async mark(id = this.current): Promise<void> {
    if (this.marked.has(id)) return;
    this.marked.add(id);
    await markAgentTab(id, true);
    if (this.groupId === undefined) await this.group([id]);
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
    const out: AgentTab[] = [];
    for (const id of this.ids) {
      const t = await chrome.tabs.get(id).catch(() => null);
      if (t) out.push({ id, title: t.title ?? '', url: t.url ?? t.pendingUrl ?? '', current: id === this.current });
    }
    return out;
  }

  async switchTo(tabId: number): Promise<PageDriver> {
    if (!this.ids.includes(tabId)) {
      const mine = (await this.list()).map((t) => `${t.id} ("${t.title}")`).join(', ');
      throw new LocalPilotError({ code: 'NO_TAB', message: `Tab ${tabId} is not one of your tabs. Your tabs: ${mine}.` });
    }
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) throw new LocalPilotError({ code: 'NO_TAB', message: `Tab ${tabId} has been closed.` });
    const wasMarked = this.marked.has(this.current);
    if (wasMarked) {
      this.marked.delete(this.current);
      await markAgentTab(this.current, false);
    }
    this.current = tabId;
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    if (wasMarked) await this.mark(tabId);
    this.opts.onChange?.();
    return this.drv(tabId).page;
  }

  async open(url: string, active: boolean): Promise<AgentTab> {
    const from = await chrome.tabs.get(this.current).catch(() => null);
    const t = await chrome.tabs.create({ url, active, ...(from ? { windowId: from.windowId, index: from.index + 1, openerTabId: from.id } : {}) });
    if (t.id === undefined) throw new LocalPilotError({ code: 'NO_TAB', message: 'Chrome did not open the tab.' });
    this.ids.push(t.id);
    await this.group([t.id]);
    this.opts.onChange?.();
    return { id: t.id, title: t.title ?? '', url: t.pendingUrl ?? url, current: false };
  }

  async close(tabId: number): Promise<void> {
    if (!this.ids.includes(tabId)) throw new LocalPilotError({ code: 'NO_TAB', message: `Tab ${tabId} is not one of your tabs, so it can't be closed.` });
    if (tabId === this.ids[0]) throw new LocalPilotError({ code: 'NO_TAB', message: "That is the user's own tab, where the task started; it stays open." });
    await this.drivers.get(tabId)?.act.dispose().catch(() => {});
    this.drivers.delete(tabId);
    this.marked.delete(tabId);
    await chrome.tabs.remove(tabId);
    this.ids.splice(this.ids.indexOf(tabId), 1);
    if (this.current === tabId) this.current = this.ids[this.ids.length - 1] ?? this.ids[0] ?? tabId;
    this.opts.onChange?.();
  }

  /** End of task: glow and cursor off, debugger detached everywhere. */
  async dispose(): Promise<void> {
    for (const [id, d] of this.drivers) {
      await d.act.hideCursor().catch(() => {});
      await d.page.clearHighlight().catch(() => {});
      // resize_window lasts for the task only.
      const s = CdpSession.get(id);
      if (s.emulating && s.attached) {
        await s.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
        await s.send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
        s.emulating = false;
      }
      if (this.marked.has(id)) await markAgentTab(id, false);
      await d.act.dispose().catch(() => {});
    }
    this.marked.clear();
  }
}
