import { describeChange, type Observed } from '../agent/verify';
import { WebHandError } from '../shared/errors';
import type { ElementInfo, HitTestResult, PageSnapshot, PageState, Point, TableData } from '../shared/pageProtocol';
import { alreadyClosed, describeDialog, type ClosedDialog, type PageDialog } from '../shared/dialogs';
import { CdpSession } from './cdp';
import { getShotMapping, imageToPage } from './coords';
import { parseCombo } from './keys';
import { sendToTab } from './page';

export interface ActionOutcome {
  /** Plain-language result for the model, including verification. */
  observation: string;
  changed: boolean;
  /** The page after the action (and after it settled). */
  after: PageSnapshot | null;
  /** The input reached the page (false = stopped or refused before dispatch). */
  dispatched: boolean;
  /** Tabs this action opened (window.open, target=_blank, "open in Word"…). */
  newTabs?: OpenedTab[];
  /** Nothing was done and nothing went wrong: the observation is news. */
  info?: boolean;
}

export interface OpenedTab {
  id: number;
  title: string;
  url: string;
}

export interface DriverOptions {
  outlineChars: number;
  signal: AbortSignal;
  /** Visible agent cursor; ms = glide time before each pointer action. */
  cursor?: { enabled: boolean; ms: number };
  /** Called for each tab an action opens, before the result is reported. */
  onNewTab?: (tab: OpenedTab) => Promise<void> | void;
}

export type ClickTarget = { ref: number } | { x: number; y: number };

export interface UploadFile {
  name: string;
  type: string;
  /** Base64 bytes. */
  data: string;
}

export interface ActionDriver {
  info(ref: number): Promise<ElementInfo>;
  focusedInfo(): Promise<ElementInfo | null>;
  click(target: ClickTarget, opts: { button?: 'left' | 'right' | 'middle'; double?: boolean }): Promise<ActionOutcome>;
  hover(ref: number): Promise<ActionOutcome>;
  type(ref: number, text: string, opts: { clear?: boolean; submit?: boolean }): Promise<ActionOutcome>;
  key(keys: string): Promise<ActionOutcome>;
  formInput(ref: number, value: string): Promise<ActionOutcome>;
  scroll(o: { direction?: 'up' | 'down' | 'left' | 'right'; ref?: number; amount?: number }): Promise<ActionOutcome>;
  navigate(url: string): Promise<ActionOutcome>;
  reload(): Promise<ActionOutcome>;
  wait(o: { ms?: number; text?: string; selector?: string }): Promise<string>;
  find(query: string): Promise<{ matches: string[]; scrolled: boolean }>;
  drag(from: ClickTarget, to: ClickTarget): Promise<ActionOutcome>;
  /** The JavaScript dialog currently blocking the page, if any. */
  dialog(): PageDialog | null;
  /** The same, after checking that a dialog from before a restart is still there. */
  currentDialog(): Promise<PageDialog | null>;
  /** expected: the dialog the user approved (its `at`); another one is not answered. */
  handleDialog(accept: boolean, text?: string, expected?: number): Promise<ActionOutcome>;
  /** Resolves when the open dialog is closed, by whoever. */
  dialogClosed(): Promise<void>;
  /** Dialogs opened, and closed by the user, since the last call. */
  dialogNews(): { opened: PageDialog[]; closed: ClosedDialog[] };
  /** What the agent does next, named in reports of dialogs that open after it. */
  startAction(label: string): void;
  setFiles(ref: number, files: UploadFile[]): Promise<ActionOutcome>;
  /**
   * What is at x/y. Coordinates are pixels in the latest screenshot (mapped to page CSS px
   * through its DPR and downscaling), or viewport CSS px if no screenshot was taken.
   */
  resolvePoint(x: number, y: number): Promise<HitTestResult>;
  /** Editable fields nearest to a ref, as outline lines. */
  nearbyEditables(ref: number): Promise<string[]>;
  /** Select text in an element (select_text). */
  selectText(ref: number, text?: string): Promise<string>;
  /** The tab's debugger session (attached), for console/network/run_js/emulation. */
  devtools(): Promise<CdpSession>;
  /** Table (or grid) contents as rows of cell text (extract_table). */
  table(ref?: number): Promise<TableData>;
  /** Hide the visible cursor (end of task). */
  hideCursor(): Promise<void>;
  /** End of task: clean up, then release the debugger. Waits for an open dialog to close, without blocking. */
  dispose(cleanup?: () => Promise<void>): Promise<void>;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

const stopped = () => new WebHandError({ code: 'ABORTED', message: 'Stopped.' });

async function waitForLoad(tabId: number, timeoutMs: number, signal: AbortSignal): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !signal.aborted) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === 'complete') return;
    await sleep(100, signal);
  }
}

export function createActionDriver(tabId: number, opts: DriverOptions): ActionDriver {
  const { signal } = opts;
  const session = CdpSession.get(tabId);
  session.hold();
  /** null = not tried yet; string = why we fell back to page events. */
  let fallbackReason: string | null | undefined;

  const tab = async () => {
    const t = await chrome.tabs.get(tabId);
    return t as chrome.tabs.Tab & { id: number };
  };
  const send = async <T>(req: Parameters<typeof sendToTab>[1], timeoutMs?: number): Promise<T> => sendToTab<T>(await tab(), req, timeoutMs);

  /** Trusted input via CDP when possible; remembers why not, once. */
  const trusted = async (): Promise<CdpSession | null> => {
    if (fallbackReason !== undefined && fallbackReason !== null) return null;
    try {
      await session.attach();
      fallbackReason = null;
      return session;
    } catch (err) {
      fallbackReason = err instanceof Error ? err.message : String(err);
      return null;
    }
  };

  const observe = async (): Promise<Observed & { snapshot: PageSnapshot }> => {
    const [state, snapshot] = await Promise.all([
      send<PageState>({ type: 'page/state' }),
      send<PageSnapshot>({ type: 'page/snapshot', options: { filter: 'all', maxChars: opts.outlineChars, compact: true } }),
    ]);
    return { state, outline: snapshot.full ?? snapshot.text, snapshot };
  };

  /** Wait for navigation, network quiet and DOM quiet (each ≤ a few seconds). */
  const settle = async (): Promise<string[]> => {
    const notes: string[] = [];
    await sleep(150, signal);
    const t = await tab().catch(() => null);
    if (t?.status === 'loading') await waitForLoad(tabId, 15_000, signal);
    if (signal.aborted) return notes;
    const [net, dom] = await Promise.all([
      session.attached ? session.networkIdle(500, 6000, signal) : Promise.resolve(true),
      send<{ settled: boolean }>({ type: 'page/settle', quietMs: 500, timeoutMs: 6000 }).catch(() => ({ settled: false })),
    ]);
    if (!net) notes.push('(Network was still busy after 6 s.)');
    if (!dom.settled) notes.push('(The page was still changing after 6 s; it may still be loading.)');
    return notes;
  };

  /** observe → act → settle → observe → describe. */
  const run = async (act: () => Promise<string[] | void>): Promise<ActionOutcome> => {
    if (signal.aborted) throw stopped();
    const before = await observe();
    if (signal.aborted) throw stopped();
    // An action can open a dialog (confirm "Delete?"), which blocks the input call itself.
    const watch = session.attached || fallbackReason === undefined ? session.nextDialog() : null;
    const dialogWon = (d: PageDialog) => ({ dialog: d });
    let extra: string[] = [];
    let settleNotes: string[] = [];
    // Tabs and windows the action opens (window.open, target=_blank) name this tab as opener.
    const opened: number[] = [];
    const onCreated = (t: chrome.tabs.Tab) => {
      if (t.id !== undefined && t.openerTabId === tabId) opened.push(t.id);
    };
    chrome.tabs.onCreated.addListener(onCreated);
    const reportTabs = async (): Promise<{ notes: string[]; tabs: OpenedTab[] }> => {
      chrome.tabs.onCreated.removeListener(onCreated);
      const tabs: OpenedTab[] = [];
      for (const id of opened) {
        await waitForLoad(id, 10_000, signal);
        const t = await chrome.tabs.get(id).catch(() => null);
        if (!t) continue;
        const info = { id, title: t.title ?? '', url: t.url || t.pendingUrl || '' };
        tabs.push(info);
        await opts.onNewTab?.(info);
      }
      const notes = tabs.map(
        (t) => `This action opened a NEW TAB (tab_id ${t.id}): "${t.title}" ${t.url}. The original tab stays open. Call switch_tab with tab_id ${t.id} to work in the new tab. Do not repeat the action: it worked.`,
      );
      return { notes, tabs };
    };
    try {
      const outcome = await Promise.race([
        (async () => {
          extra = (await act()) ?? [];
          settleNotes = await settle();
          return null;
        })(),
        ...(watch ? [watch.promise.then(dialogWon)] : []),
      ]);
      if (outcome?.dialog) {
        const t = await reportTabs();
        return { observation: [...extra, ...t.notes, describeDialog(outcome.dialog)].join('\n'), changed: true, after: null, dispatched: true, newTabs: t.tabs };
      }
    } catch (err) {
      if (session.dialog) {
        const t = await reportTabs();
        return { observation: [...t.notes, describeDialog(session.dialog)].join('\n'), changed: true, after: null, dispatched: true, newTabs: t.tabs };
      }
      chrome.tabs.onCreated.removeListener(onCreated);
      throw err;
    } finally {
      watch?.cancel();
    }
    const newTabs = await reportTabs();
    if (signal.aborted) {
      return { observation: ['The action ran, then the task was stopped before the result was checked.', ...newTabs.notes].join('\n'), changed: newTabs.tabs.length > 0, after: null, dispatched: true, newTabs: newTabs.tabs };
    }
    const after = await observe().catch(() => null);
    if (!after) {
      return { observation: [...extra, ...newTabs.notes, 'The action ran; the page could not be read afterwards (it may be navigating).', ...settleNotes].join('\n'), changed: true, after: null, dispatched: true, newTabs: newTabs.tabs };
    }
    const mode = fallbackReason ? [`(Used page events instead of trusted input: ${fallbackReason})`] : [];
    const change = describeChange(before, after, [...extra, ...settleNotes, ...mode]);
    if (newTabs.tabs.length) {
      // A new tab is a visible result even when the original page didn't change.
      const body = change.changed ? change.text : extra.concat(settleNotes, mode).join('\n');
      return { observation: [...newTabs.notes, body].filter(Boolean).join('\n'), changed: true, after: after.snapshot, dispatched: true, newTabs: newTabs.tabs };
    }
    return { observation: change.text, changed: change.changed, after: after.snapshot, dispatched: true };
  };

  /** Glide the visible cursor to a point before a pointer action (purely visual). */
  const cursor = async (op: 'move' | 'click' | 'type', at: { x: number; y: number } | { ref: number }) => {
    if (signal.aborted) return;
    // Without the visible cursor this still tells the page to keep its Stop button out of the way.
    const visible = opts.cursor?.enabled ?? false;
    await send({ type: 'page/cursor', op, ...at, durationMs: visible ? (opts.cursor?.ms ?? 300) : 0, visible }).catch(() => {});
  };

  const resolvePoint = async (x: number, y: number): Promise<HitTestResult> => {
    const m = getShotMapping(tabId);
    if (m) {
      const p = imageToPage(m, x, y);
      return send<HitTestResult>({ type: 'page/hitTest', x: p.x, y: p.y, page: true });
    }
    return send<HitTestResult>({ type: 'page/hitTest', x, y, page: false });
  };
  const hitNote = (x: number, y: number, h: HitTestResult) => `(${Math.round(x)},${Math.round(y)}) → ${h.desc}${h.ref !== null ? ` [${h.ref}]` : ''}`;

  const point = async (ref: number): Promise<Point & { info: ElementInfo }> => {
    const p = await send<Point & { info: ElementInfo }>({ type: 'page/point', ref });
    if (p.info.disabled) throw new WebHandError({ code: 'UNKNOWN', message: `Element [${ref}] ${p.info.role} "${p.info.name}" is disabled.` });
    return p;
  };

  return {
    info: (ref) => send<ElementInfo>({ type: 'page/info', ref }),
    focusedInfo: () => send<ElementInfo | null>({ type: 'page/focusedInfo' }),

    click: (target, o) =>
      run(async () => {
        const notes: string[] = [];
        let p: Point;
        let ref: number | undefined;
        if ('ref' in target) {
          ref = target.ref;
          p = await point(target.ref);
          if (p.covered) notes.push(`Warning: the element seemed covered by ${p.covered}; the click may have hit that instead.`);
        } else {
          // Hit-test first and say what is there: coordinates are easy to get wrong.
          const h = await resolvePoint(target.x, target.y);
          notes.push(`Clicked ${hitNote(target.x, target.y, h)}. Prefer refs: coordinates are approximate.`);
          p = { x: h.x, y: h.y };
          ref = h.ref ?? undefined;
        }
        if (signal.aborted) throw stopped();
        await cursor('click', { x: p.x, y: p.y });
        const cdp = await trusted();
        if (cdp) await cdp.click(p.x, p.y, o);
        else if (ref !== undefined) await send({ type: 'page/syntheticClick', ref, double: o.double ?? false, button: o.button ?? 'left' });
        else throw new WebHandError({ code: 'DEBUGGER_REFUSED', message: `Clicking by coordinates needs the debugger (${fallbackReason}). Click by ref instead.` });
        return notes;
      }),

    hover: (ref) =>
      run(async () => {
        const p = await point(ref);
        await cursor('move', { x: p.x, y: p.y });
        const cdp = await trusted();
        if (cdp) await cdp.hover(p.x, p.y);
        else return ['Hover needs the debugger; nothing was done.'];
      }),

    type: (ref, text, o) =>
      run(async () => {
        const p = await point(ref);
        await cursor('type', { ref });
        const cdp = await trusted();
        const focused = await send<boolean>({ type: 'page/focus', ref, clear: false });
        if (!focused && cdp) await cdp.click(p.x, p.y); // a real click focuses custom editors
        await send<boolean>({ type: 'page/focus', ref, clear: o.clear ?? false });
        if (signal.aborted) throw stopped();
        if (cdp) await cdp.insertText(text);
        else await send({ type: 'page/syntheticType', ref, text });
        const value = await send<string>({ type: 'page/value', ref }).catch(() => '');
        const notes = value.includes(text) ? [`The field now contains "${value.length > 120 ? `${value.slice(0, 119)}…` : value}".`] : [`Warning: the text did not appear in the field as typed (field value: "${value.slice(0, 120)}").`];
        if (o.submit) {
          if (cdp) for (const step of parseCombo('Enter')) await cdp.keyEvent(step);
          else await send({ type: 'page/syntheticKey', key: 'Enter' });
          notes.push('Pressed Enter.');
        }
        return notes;
      }),

    key: (keys) =>
      run(async () => {
        const steps = parseCombo(keys);
        const cdp = await trusted();
        if (cdp) for (const step of steps) await cdp.keyEvent(step);
        else await send({ type: 'page/syntheticKey', key: steps.find((s) => s.type !== 'keyUp' && !['Control', 'Shift', 'Alt', 'Meta'].includes(s.key))?.key ?? keys });
      }),

    formInput: (ref, value) =>
      run(async () => {
        await send({ type: 'page/scrollIntoView', ref });
        const result = await send<string>({ type: 'page/formInput', ref, value });
        return [`Set [${ref}]: ${result}.`];
      }),

    scroll: (o) =>
      run(async () => {
        if (o.ref !== undefined) {
          await send({ type: 'page/scrollIntoView', ref: o.ref });
          return;
        }
        const t = await tab();
        const step = o.amount ?? Math.round((t.height ?? 800) * 0.8);
        const dx = o.direction === 'left' ? -step : o.direction === 'right' ? step : 0;
        const dy = o.direction === 'up' ? -step : o.direction === 'down' || !o.direction ? step : 0;
        const cdp = await trusted();
        if (cdp) {
          // A wheel over the main list scrolls whatever the user would scroll there.
          const p = await send<Point>({ type: 'page/wheelPoint' });
          await cdp.wheel(p.x, p.y, dx, dy);
        } else {
          const r = await send<string>({ type: 'page/scrollFallback', dx, dy });
          return [r];
        }
      }),

    navigate: (url) =>
      run(async () => {
        if (url === 'back') await chrome.tabs.goBack(tabId);
        else if (url === 'forward') await chrome.tabs.goForward(tabId);
        else await chrome.tabs.update(tabId, { url });
        await sleep(300, signal);
        await waitForLoad(tabId, 20_000, signal);
      }),

    reload: () =>
      run(async () => {
        await chrome.tabs.reload(tabId);
        await sleep(300, signal);
        await waitForLoad(tabId, 20_000, signal);
      }),

    async wait(o) {
      if (o.text !== undefined || o.selector !== undefined) {
        const found = await send<boolean>({ type: 'page/waitFor', text: o.text, selector: o.selector, timeoutMs: Math.min(o.ms ?? 10_000, 30_000) }, 35_000);
        const what = o.text !== undefined ? `text "${o.text}"` : `selector ${o.selector}`;
        return found ? `Found ${what}.` : `Timed out: ${what} did not appear.`;
      }
      const ms = Math.min(o.ms ?? 1000, 30_000);
      await sleep(ms, signal);
      if (signal.aborted) throw stopped();
      return `Waited ${ms} ms.`;
    },

    find: (query) => send<{ matches: string[]; scrolled: boolean }>({ type: 'page/find', query, scroll: true }),

    drag: (from, to) =>
      run(async () => {
        const notes: string[] = [];
        const resolve = async (t: ClickTarget): Promise<{ x: number; y: number }> => {
          if ('ref' in t) return point(t.ref);
          const h = await resolvePoint(t.x, t.y);
          notes.push(hitNote(t.x, t.y, h));
          return { x: h.x, y: h.y };
        };
        const a = await resolve(from);
        const b = await resolve(to);
        const cdp = await trusted();
        if (!cdp) throw new WebHandError({ code: 'DEBUGGER_REFUSED', message: `Dragging needs the debugger (${fallbackReason}).` });
        await cursor('move', a);
        const how = await cdp.drag(a, b);
        await cursor('click', b);
        return [...notes, how === 'html5' ? 'Dragged (HTML drag-and-drop).' : 'Dragged (mouse moves; the page did not start an HTML drag).'];
      }),

    dialog: () => session.dialog,
    currentDialog: () => session.current(),
    dialogClosed: () => session.whenClosed(),
    dialogNews: () => ({ opened: session.takeOpened(), closed: session.takeClosed() }),
    startAction: (label) => {
      session.lastAction = label;
    },

    async handleDialog(accept, text, expected) {
      const refused = (observation: string): ActionOutcome => ({ observation, changed: false, after: null, dispatched: false });
      const tell = async (): Promise<ActionOutcome> => {
        const d = session.dialog;
        if (d) return refused(describeDialog(d));
        await session.attach().catch(() => {});
        if (session.attached && !(await session.responds())) {
          return refused('The page does not respond. A dialog may have opened before WebHand was attached; Chrome lets only the user answer it. Ask the user with ask_user to look at the page, then continue.');
        }
        const last = session.lastDialog;
        if (!last) return refused('No dialog is open, and none has been seen in this tab.');
        session.takeClosed(); // this result is the news
        const after = await observe().catch(() => null);
        return { observation: alreadyClosed(last), changed: false, after: after?.snapshot ?? null, dispatched: false, info: true };
      };
      const d = await session.current();
      if (!d) return tell();
      if (expected !== undefined && d.at !== expected) return refused(`Nothing was answered: the dialog you meant is closed, and another one opened. ${describeDialog(d)}`);
      if ((await session.handleDialog(accept, text, 'agent')) !== 'answered') return tell();
      const what = `${accept ? 'Accepted' : 'Dismissed'} the ${d.type} dialog "${d.message}"${text !== undefined && d.type === 'prompt' && accept ? ` with "${text}"` : ''}.`;
      const notes = await settle();
      const after = await observe().catch(() => null);
      return { observation: [what, ...notes, ...(session.dialog ? [describeDialog(session.dialog)] : [])].join('\n'), changed: true, after: after?.snapshot ?? null, dispatched: true };
    },

    setFiles: (ref, files) =>
      run(async () => {
        const r = await send<string>({ type: 'page/setFiles', ref, files }, 60_000);
        return [r];
      }),

    resolvePoint,
    nearbyEditables: (ref) => send<string[]>({ type: 'page/nearbyEditables', ref }),
    selectText: (ref, text) => send<string>({ type: 'page/selectText', ref, ...(text ? { text } : {}) }),
    devtools: async () => {
      await session.attach();
      return session;
    },
    table: (ref) => send<TableData>({ type: 'page/table', ...(ref !== undefined ? { ref } : {}) }),
    hideCursor: async () => {
      await send({ type: 'page/cursor', op: 'hide' }).catch(() => {});
    },

    dispose: (cleanup) => session.release(cleanup),
  };
}
