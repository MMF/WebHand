import { describeChange, type Observed } from '../agent/verify';
import { LocalPilotError } from '../shared/errors';
import type { ElementInfo, PageSnapshot, PageState, Point } from '../shared/pageProtocol';
import { CdpSession, type PageDialog } from './cdp';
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
}

export type ClickTarget = { ref: number } | { x: number; y: number };

export interface UploadFile {
  name: string;
  type: string;
  /** Base64 bytes. */
  data: string;
}

export function describeDialog(d: PageDialog): string {
  const kind = d.type === 'beforeunload' ? '"Leave this page?" (beforeunload)' : d.type;
  return [
    `A JavaScript ${kind} dialog is open${d.message ? `: "${d.message}"` : ''}.`,
    d.type === 'prompt' ? `It asks for text (default "${d.defaultPrompt ?? ''}").` : '',
    'The page is frozen until it is handled: call handle_dialog with action "accept" or "dismiss".',
  ]
    .filter(Boolean)
    .join(' ');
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
  handleDialog(accept: boolean, text?: string): Promise<ActionOutcome>;
  setFiles(ref: number, files: UploadFile[]): Promise<ActionOutcome>;
  /** Release the debugger (end of task). */
  dispose(): Promise<void>;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

const stopped = () => new LocalPilotError({ code: 'ABORTED', message: 'Stopped.' });

async function waitForLoad(tabId: number, timeoutMs: number, signal: AbortSignal): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !signal.aborted) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === 'complete') return;
    await sleep(100, signal);
  }
}

export function createActionDriver(tabId: number, opts: { outlineChars: number; signal: AbortSignal }): ActionDriver {
  const { signal } = opts;
  const session = CdpSession.get(tabId);
  /** null = not tried yet; string = why we fell back to page events. */
  let fallbackReason: string | null | undefined;

  const tab = async () => {
    const t = await chrome.tabs.get(tabId);
    return t as chrome.tabs.Tab & { id: number };
  };
  /**
   * Talk to the content script, but never hang: a JavaScript dialog freezes the page
   * (and the content script with it), so race every request against dialogs and a timeout.
   */
  const send = async <T>(req: Parameters<typeof sendToTab>[1], timeoutMs = 20_000): Promise<T> => {
    if (session.dialog) throw new LocalPilotError({ code: 'UNKNOWN', message: describeDialog(session.dialog) });
    const t = await tab();
    const watch = session.attached ? session.nextDialog() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        sendToTab<T>(t, req),
        ...(watch ? [watch.promise.then((d): never => { throw new LocalPilotError({ code: 'UNKNOWN', message: describeDialog(d) }); })] : []),
        new Promise<never>((_, rej) => {
          timer = setTimeout(
            () => rej(new LocalPilotError({ code: 'UNKNOWN', message: 'The page did not respond within 20 s. It may be frozen by a dialog or busy; ask the user to check the tab.' })),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      watch?.cancel();
      clearTimeout(timer);
    }
  };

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
      send<PageSnapshot>({ type: 'page/snapshot', options: { filter: 'all', maxChars: opts.outlineChars } }),
    ]);
    return { state, outline: snapshot.text, snapshot };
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
        return { observation: `${extra.length ? `${extra.join('\n')}\n` : ''}${describeDialog(outcome.dialog)}`, changed: true, after: null, dispatched: true };
      }
    } catch (err) {
      if (session.dialog) return { observation: describeDialog(session.dialog), changed: true, after: null, dispatched: true };
      throw err;
    } finally {
      watch?.cancel();
    }
    if (signal.aborted) {
      return { observation: 'The action ran, then the task was stopped before the result was checked.', changed: false, after: null, dispatched: true };
    }
    const after = await observe().catch(() => null);
    if (!after) {
      return { observation: [...extra, 'The action ran; the page could not be read afterwards (it may be navigating).', ...settleNotes].join('\n'), changed: true, after: null, dispatched: true };
    }
    const mode = fallbackReason ? [`(Used page events instead of trusted input: ${fallbackReason})`] : [];
    const change = describeChange(before, after, [...extra, ...settleNotes, ...mode]);
    return { observation: change.text, changed: change.changed, after: after.snapshot, dispatched: true };
  };

  const point = async (ref: number): Promise<Point & { info: ElementInfo }> => {
    const p = await send<Point & { info: ElementInfo }>({ type: 'page/point', ref });
    if (p.info.disabled) throw new LocalPilotError({ code: 'UNKNOWN', message: `Element [${ref}] ${p.info.role} "${p.info.name}" is disabled.` });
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
          p = target;
        }
        if (signal.aborted) throw stopped();
        const cdp = await trusted();
        if (cdp) await cdp.click(p.x, p.y, o);
        else if (ref !== undefined) await send({ type: 'page/syntheticClick', ref, double: o.double ?? false, button: o.button ?? 'left' });
        else throw new LocalPilotError({ code: 'DEBUGGER_REFUSED', message: `Clicking by coordinates needs the debugger (${fallbackReason}). Click by ref instead.` });
        return notes;
      }),

    hover: (ref) =>
      run(async () => {
        const p = await point(ref);
        const cdp = await trusted();
        if (cdp) await cdp.hover(p.x, p.y);
        else return ['Hover needs the debugger; nothing was done.'];
      }),

    type: (ref, text, o) =>
      run(async () => {
        const p = await point(ref);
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
        const found = await send<boolean>({ type: 'page/waitFor', text: o.text, selector: o.selector, timeoutMs: Math.min(o.ms ?? 10_000, 30_000) });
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
        const resolve = async (t: ClickTarget) => ('ref' in t ? point(t.ref) : t);
        const a = await resolve(from);
        const b = await resolve(to);
        const cdp = await trusted();
        if (!cdp) throw new LocalPilotError({ code: 'DEBUGGER_REFUSED', message: `Dragging needs the debugger (${fallbackReason}).` });
        const how = await cdp.drag(a, b);
        return [how === 'html5' ? 'Dragged (HTML drag-and-drop).' : 'Dragged (mouse moves; the page did not start an HTML drag).'];
      }),

    dialog: () => session.dialog,

    async handleDialog(accept, text) {
      const d = session.dialog;
      if (!d) return { observation: 'No dialog is open.', changed: false, after: null, dispatched: false };
      await session.handleDialog(accept, text);
      const notes = await settle();
      const after = await observe().catch(() => null);
      const what = `${accept ? 'Accepted' : 'Dismissed'} the ${d.type} dialog "${d.message}"${text !== undefined && d.type === 'prompt' && accept ? ` with "${text}"` : ''}.`;
      return { observation: [what, ...notes].join('\n'), changed: true, after: after?.snapshot ?? null, dispatched: true };
    },

    setFiles: (ref, files) =>
      run(async () => {
        const r = await send<string>({ type: 'page/setFiles', ref, files }, 60_000);
        return [r];
      }),

    dispose: () => session.detach(),
  };
}
