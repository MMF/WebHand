import { dialogKey, dialogTab, type ClosedDialog, type DialogRecord, type PageDialog } from '../shared/dialogs';
import { WebHandError } from '../shared/errors';

export type { PageDialog } from '../shared/dialogs';

type Send = <R>(method: string, params?: object) => Promise<R>;

/**
 * One debugger session per tab for the length of a task: trusted mouse/keyboard input
 * (Input.*) and network activity tracking (for "wait until the page settles").
 * Chrome shows a "WebHand started debugging this browser" bar while attached.
 */
export interface ConsoleEntry {
  level: 'error' | 'warning' | 'info' | 'log' | 'debug';
  text: string;
  /** Where it came from: console, exception, network, violation… */
  source: string;
  url?: string;
  line?: number;
  at: number;
}

export interface NetworkEntry {
  url: string;
  method: string;
  type: string;
  at: number;
  status?: number;
  mimeType?: string;
  size?: number;
  ms?: number;
  failed?: string;
}

const MAX_CONSOLE = 500;
const MAX_NETWORK = 400;

function argText(a: unknown): string {
  const o = (a ?? {}) as { type?: string; value?: unknown; description?: string; unserializableValue?: string };
  if (o.value !== undefined) return typeof o.value === 'string' ? o.value : JSON.stringify(o.value);
  return o.unserializableValue ?? o.description ?? o.type ?? '';
}

export function consoleEntry(method: string, p: Record<string, unknown>): ConsoleEntry | null {
  const at = Date.now();
  if (method === 'Runtime.consoleAPICalled') {
    const t = String(p.type ?? 'log');
    const level: ConsoleEntry['level'] = t === 'error' || t === 'assert' ? 'error' : t === 'warning' ? 'warning' : t === 'info' ? 'info' : t === 'debug' ? 'debug' : 'log';
    const frame = ((p.stackTrace as { callFrames?: { url?: string; lineNumber?: number }[] } | undefined)?.callFrames ?? [])[0];
    return { level, text: ((p.args as unknown[]) ?? []).map(argText).join(' ').slice(0, 2000), source: 'console', url: frame?.url, line: frame?.lineNumber !== undefined ? frame.lineNumber + 1 : undefined, at };
  }
  if (method === 'Runtime.exceptionThrown') {
    const d = (p.exceptionDetails ?? {}) as { text?: string; url?: string; lineNumber?: number; exception?: { description?: string } };
    return { level: 'error', text: `${d.exception?.description ?? d.text ?? 'Uncaught exception'}`.slice(0, 2000), source: 'exception', url: d.url, line: d.lineNumber !== undefined ? d.lineNumber + 1 : undefined, at };
  }
  const e = (p.entry ?? {}) as { level?: string; text?: string; source?: string; url?: string; lineNumber?: number };
  const level: ConsoleEntry['level'] = e.level === 'error' ? 'error' : e.level === 'warning' ? 'warning' : e.level === 'verbose' ? 'debug' : 'info';
  return { level, text: String(e.text ?? '').slice(0, 2000), source: e.source ?? 'browser', url: e.url, line: e.lineNumber, at };
}

/** A page that takes longer than this to evaluate "1" is frozen, most likely by a dialog. */
const FROZEN_MS = 1000;
const after = <T>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));

export class CdpSession {
  private static readonly sessions = new Map<number, CdpSession>();
  private static listening = false;

  attached = false;
  /** Set when the user closed the debugging bar or DevTools took over. */
  detachReason: string | undefined;
  private readonly inflight = new Map<string, number>();
  private lastNetwork = 0;
  /** The open JavaScript dialog, if any: the page is frozen until it's handled. */
  dialog: PageDialog | null = null;
  /** The last dialog that closed in this tab, and how. */
  lastDialog: ClosedDialog | null = null;
  /** Described by the loop: what the agent did last. */
  lastAction: string | undefined;
  /** Closed by the user, not yet reported to the model. */
  private untold: ClosedDialog[] = [];
  /** Dialogs that opened, for the claim check. */
  private opened: PageDialog[] = [];
  private answeredBy: ClosedDialog['closedBy'] = 'user';
  private loading: Promise<void> | undefined;
  /** `dialog` comes from storage or from before a detach: its closing may go unreported. */
  private unsure = false;
  private probe: Promise<boolean> | undefined;
  private closeWaiters = new Set<() => void>();
  /** A task uses this tab. */
  private held = false;
  /** The task ended with a dialog open: run this when it closes, then detach. */
  private cleanup: (() => Promise<void>) | undefined;
  private dialogWaiters = new Set<(d: PageDialog) => void>();
  private dragData: unknown = null;
  /** resize_window set a device-metrics override: cleared at the end of the task. */
  emulating = false;
  /** Console messages and errors since the debugger attached (read_console). */
  readonly console: ConsoleEntry[] = [];
  /** Requests since the debugger attached (read_network), newest last. */
  readonly network = new Map<string, NetworkEntry>();

  private constructor(readonly tabId: number) {}

  static get(tabId: number): CdpSession {
    CdpSession.listen();
    let s = CdpSession.sessions.get(tabId);
    if (!s) {
      s = new CdpSession(tabId);
      CdpSession.sessions.set(tabId, s);
    }
    return s;
  }

  static async detachAll(): Promise<void> {
    await Promise.all([...CdpSession.sessions.values()].map((s) => s.detach()));
  }

  /** Called on every worker start: a dialog that the user closes must wake the worker. */
  static listen(): void {
    if (CdpSession.listening) return;
    CdpSession.listening = true;
    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (source.tabId === undefined) return;
      const s = method.startsWith('Page.javascriptDialog') ? CdpSession.get(source.tabId) : CdpSession.sessions.get(source.tabId);
      if (s) s.onEvent(method, (params ?? {}) as Record<string, unknown>);
    });
    chrome.debugger.onDetach.addListener((source, reason) => {
      const s = source.tabId !== undefined ? CdpSession.sessions.get(source.tabId) : undefined;
      if (s) {
        s.attached = false;
        s.detachReason = reason;
        s.inflight.clear();
        // The dialog outlives the debugger, unless the tab itself is gone.
        if (reason === 'target_closed') s.forget();
        else s.loseSight();
      }
    });
    chrome.tabs.onRemoved.addListener((tabId) => {
      CdpSession.sessions.get(tabId)?.forget();
      CdpSession.sessions.delete(tabId);
      void chrome.storage.session.remove(dialogKey(tabId)).catch(() => {});
    });
    // Dialogs left open by an earlier worker: check that they are still there.
    void chrome.storage.session.get(null).then((all) => {
      for (const [key, value] of Object.entries(all)) {
        const tabId = dialogTab(key);
        if (tabId !== null && (value as DialogRecord).open) void CdpSession.get(tabId).current();
      }
    });
  }

  private attaching: Promise<void> | undefined;

  attach(): Promise<void> {
    if (this.attached) return Promise.resolve();
    return (this.attaching ??= this.attachNow().finally(() => (this.attaching = undefined)));
  }

  private async attachNow(): Promise<void> {
    const target = { tabId: this.tabId };
    const started = Date.now();
    let reused = false;
    try {
      await chrome.debugger.attach(target, '1.3');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already attached/i.test(msg) && !this.detachReason) {
        // Attached by us in an earlier worker lifetime: reuse it.
        reused = true;
      } else {
        throw new WebHandError({
          code: 'DEBUGGER_REFUSED',
          message: /already attached/i.test(msg)
            ? 'Another debugger (e.g. DevTools) is attached to this tab, so WebHand used page events instead of trusted input.'
            : 'Chrome would not let WebHand attach its debugger to this page (chrome:// pages and the Web Store are off limits).',
          detail: msg,
        });
      }
    }
    this.attached = true;
    this.detachReason = undefined;
    await this.restore();
    const enabled = Promise.all([
      this.command('Network.enable', { maxTotalBufferSize: 1_000_000 }).catch(() => {}),
      // Console + uncaught errors (Runtime) and browser log entries (Log replays what it has).
      this.command('Runtime.enable').catch(() => {}),
      this.command('Log.enable').catch(() => {}),
      // Page events report JavaScript dialogs, which would otherwise freeze the agent.
      this.command('Page.enable').catch(() => {}),
    ]);
    // A frozen page answers none of these until its dialog is closed, so never wait for them blindly.
    if (await this.responds()) {
      if (this.dialog && this.dialog.at < started) this.closedUnseen();
      await Promise.race([enabled, after(5000, undefined)]);
    } else if (this.dialog && reused) {
      this.unsure = false; // never detached: the closing will be reported
    }
  }

  // ── JavaScript dialogs ──

  /** Does the page run script? Not while a dialog is open. */
  async responds(): Promise<boolean> {
    this.probe ??= this.command('Runtime.evaluate', { expression: '1' })
      .then(
        () => true,
        // An error is an answer too, unless the debugger went away.
        (err: unknown) => !/detached|not attached/i.test(String(err)),
      )
      .then((ok) => {
        this.probe = undefined;
        // Also runs when the answer comes late: the page was frozen and no longer is.
        if (ok && this.unsure) this.closedUnseen();
        return ok;
      });
    return Promise.race([this.probe, after(FROZEN_MS, false)]);
  }

  /** The open dialog, after checking that one known from before a restart or detach still exists. */
  async current(): Promise<PageDialog | null> {
    await this.restore();
    if (this.dialog && this.unsure) {
      if (this.attached) await this.responds();
      else
        await this.attach().catch(() => {
          // Can't look: the page itself will show whether it is frozen.
          this.dialog = null;
          this.save();
        });
    }
    return this.dialog;
  }

  /** Read what an earlier worker recorded about this tab, once. */
  private restore(): Promise<void> {
    return (this.loading ??= (async () => {
      const key = dialogKey(this.tabId);
      const rec = (await chrome.storage.session.get(key).catch(() => ({}) as Record<string, unknown>))[key] as DialogRecord | undefined;
      if (!rec) return;
      this.lastDialog ??= rec.last ?? null;
      this.untold.unshift(...(rec.untold ?? []));
      if (rec.open && !this.dialog) {
        this.dialog = rec.open;
        this.unsure = true;
      }
    })());
  }

  private save(): void {
    const key = dialogKey(this.tabId);
    const rec: DialogRecord = {
      ...(this.dialog ? { open: this.dialog } : {}),
      ...(this.lastDialog ? { last: this.lastDialog } : {}),
      ...(this.untold.length ? { untold: this.untold } : {}),
    };
    void (Object.keys(rec).length ? chrome.storage.session.set({ [key]: rec }) : chrome.storage.session.remove(key)).catch(() => {});
  }

  private noteClosed(how: { result?: ClosedDialog['result']; userInput?: string; closedBy: ClosedDialog['closedBy'] }): void {
    const d = this.dialog;
    if (!d) return;
    this.dialog = null;
    this.unsure = false;
    this.lastDialog = { type: d.type, message: d.message, ...(d.after ? { after: d.after } : {}), ...how, at: Date.now() };
    if (how.closedBy === 'user') this.untold = [...this.untold, this.lastDialog].slice(-5);
    this.save();
    for (const w of this.closeWaiters) w();
    this.closeWaiters.clear();
    // No task uses the tab any more: the debugger only stayed for this dialog.
    if (!this.held) void this.release(this.cleanup);
  }

  private closedUnseen(): void {
    this.noteClosed({ closedBy: 'user' });
  }

  /** The debugger is gone while a dialog is open. The page's own answer tells when it is closed. */
  private loseSight(): void {
    const d = this.dialog;
    this.probe = undefined;
    if (!d) return;
    this.unsure = true;
    const gone = () => {
      if (this.dialog === d && this.unsure) this.closedUnseen();
    };
    chrome.tabs.sendMessage(this.tabId, { type: 'page/state' }, { frameId: 0 }).then(gone, (err: unknown) => {
      if (!/Receiving end does not exist|Could not establish connection/i.test(String(err))) gone();
    });
  }

  private forget(): void {
    this.dialog = null;
    this.unsure = false;
    this.cleanup = undefined;
    this.untold = [];
    this.lastDialog = null;
    this.save();
    for (const w of this.closeWaiters) w();
    this.closeWaiters.clear();
  }

  /** Dialogs the user closed since the last call, oldest first. */
  takeClosed(): ClosedDialog[] {
    const list = this.untold;
    if (!list.length) return [];
    this.untold = [];
    this.save();
    return list;
  }

  /** Dialogs that opened since the last call. */
  takeOpened(): PageDialog[] {
    return this.opened.splice(0);
  }

  /** Resolves when the open dialog closes, or at once if there is none. */
  whenClosed(): Promise<void> {
    return this.dialog ? new Promise((r) => this.closeWaiters.add(r)) : Promise.resolve();
  }

  /** A task starts using this tab: it decides from now on when to detach. */
  hold(): void {
    this.held = true;
    this.cleanup = undefined;
  }

  /**
   * The task is done with this tab. Detaching while a dialog is open would make it
   * unanswerable for WebHand, so that waits until it is closed.
   */
  async release(cleanup?: () => Promise<void>): Promise<void> {
    this.held = false;
    this.cleanup = this.dialog ? cleanup : undefined;
    if (this.dialog) return; // noteClosed comes back here
    await cleanup?.().catch(() => {});
    if (!this.held) await this.detach();
  }

  /** Resolves when a dialog opens (immediately if one is open). */
  nextDialog(): { promise: Promise<PageDialog>; cancel: () => void } {
    let cb: ((d: PageDialog) => void) | undefined;
    const promise = new Promise<PageDialog>((resolve) => {
      if (this.dialog) return resolve(this.dialog);
      cb = resolve;
      this.dialogWaiters.add(resolve);
    });
    return { promise, cancel: () => cb && this.dialogWaiters.delete(cb) };
  }

  /**
   * Answer the open dialog. closed: it was gone already. user-only: it is still open, but
   * Chrome takes no answer from a debugger that attached after it opened.
   */
  async handleDialog(accept: boolean, promptText: string | undefined, by: ClosedDialog['closedBy']): Promise<'answered' | 'closed' | 'user-only'> {
    const d = await this.current();
    if (!d) return 'closed';
    this.answeredBy = by;
    try {
      await this.send('Page.handleJavaScriptDialog', { accept, ...(promptText !== undefined ? { promptText } : {}) });
    } catch (err) {
      if (!/no dialog is showing/i.test(String(err))) throw err;
      if (this.dialog !== d) return 'closed';
      if (await this.responds()) {
        if (this.dialog === d) this.closedUnseen();
        return 'closed';
      }
      d.userOnly = true;
      this.unsure = true;
      this.save();
      return 'user-only';
    } finally {
      this.answeredBy = 'user';
    }
    // The event usually came first.
    if (this.dialog === d) this.noteClosed({ result: accept ? 'OK' : 'Cancel', ...(accept && promptText !== undefined ? { userInput: promptText } : {}), closedBy: by });
    return 'answered';
  }

  async detach(): Promise<void> {
    if (!this.attached) return;
    this.attached = false;
    await chrome.debugger.detach({ tabId: this.tabId }).catch(() => {});
    this.loseSight();
  }

  send: Send = async <R>(method: string, params?: object) => {
    if (!this.attached) await this.attach();
    try {
      return await this.command<R>(method, params);
    } catch (err) {
      if (!/debugger is not attached/i.test(String(err))) throw err;
      // Detached without an event: attach again, once.
      this.attached = false;
      this.loseSight();
      await this.attach();
      return this.command<R>(method, params);
    }
  };

  private command: Send = async <R>(method: string, params?: object) => (await chrome.debugger.sendCommand({ tabId: this.tabId }, method, params)) as R;

  private onEvent(method: string, p: Record<string, unknown>): void {
    if (method === 'Page.javascriptDialogOpening') {
      const type = p.type as PageDialog['type'];
      this.dialog = {
        type,
        message: String(p.message ?? ''),
        url: String(p.url ?? ''),
        at: Date.now(),
        ...(type === 'prompt' ? { defaultPrompt: String(p.defaultPrompt ?? '') } : {}),
        ...(this.lastAction ? { after: this.lastAction } : {}),
      };
      this.unsure = false;
      this.opened.push(this.dialog);
      this.save();
      for (const w of this.dialogWaiters) w(this.dialog);
      this.dialogWaiters.clear();
      return;
    }
    if (method === 'Page.javascriptDialogClosed') {
      const at = Date.now();
      const closedBy = this.answeredBy;
      const close = () => {
        if (!this.dialog || this.dialog.at > at) return;
        const input = this.dialog.type === 'prompt' && p.result === true ? { userInput: String(p.userInput ?? '') } : {};
        this.noteClosed({ result: p.result === true ? 'OK' : 'Cancel', ...input, closedBy });
      };
      // The first event in a new worker: what it closes is still in storage.
      if (this.dialog) close();
      else void this.restore().then(close);
      return;
    }
    if (method === 'Input.dragIntercepted') {
      this.dragData = p.data;
      return;
    }
    if (method === 'Runtime.consoleAPICalled' || method === 'Runtime.exceptionThrown' || method === 'Log.entryAdded') {
      const e = consoleEntry(method, p);
      if (e) {
        this.console.push(e);
        if (this.console.length > MAX_CONSOLE) this.console.splice(0, this.console.length - MAX_CONSOLE);
      }
      return;
    }
    const id = typeof p.requestId === 'string' ? p.requestId : undefined;
    if (!id) return;
    this.recordNetwork(method, id, p);
    if (method === 'Network.requestWillBeSent') {
      // Long-lived channels never "finish": don't wait on them.
      if (p.type !== 'WebSocket' && p.type !== 'EventSource') this.inflight.set(id, Date.now());
      this.lastNetwork = Date.now();
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      this.inflight.delete(id);
      this.lastNetwork = Date.now();
    }
  }

  private recordNetwork(method: string, id: string, p: Record<string, unknown>): void {
    if (method === 'Network.requestWillBeSent') {
      const req = (p.request ?? {}) as { url?: string; method?: string };
      this.network.set(id, { url: String(req.url ?? ''), method: String(req.method ?? 'GET'), type: String(p.type ?? 'Other'), at: Date.now() });
      if (this.network.size > MAX_NETWORK) this.network.delete(this.network.keys().next().value as string);
      return;
    }
    const e = this.network.get(id);
    if (!e) return;
    if (method === 'Network.responseReceived') {
      const r = (p.response ?? {}) as { status?: number; mimeType?: string };
      e.status = r.status;
      e.mimeType = r.mimeType;
    } else if (method === 'Network.loadingFinished') {
      e.size = typeof p.encodedDataLength === 'number' ? p.encodedDataLength : undefined;
      e.ms = Date.now() - e.at;
    } else if (method === 'Network.loadingFailed') {
      e.failed = String(p.errorText ?? 'failed') + (p.canceled ? ' (canceled)' : '');
      e.ms = Date.now() - e.at;
    }
  }

  /** Resolve when no request (younger than 5 s) has been in flight for `quietMs`. */
  async networkIdle(quietMs: number, timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (signal?.aborted) return false;
      const now = Date.now();
      for (const [id, t] of this.inflight) if (now - t > 5000) this.inflight.delete(id);
      if (this.inflight.size === 0 && now - this.lastNetwork >= quietMs) return true;
      if (now > end) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  // ── Input ──

  async click(x: number, y: number, opts: { button?: 'left' | 'right' | 'middle'; double?: boolean } = {}): Promise<void> {
    const button = opts.button ?? 'left';
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (let count = 1; count <= (opts.double ? 2 : 1); count++) {
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: count });
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: count });
    }
  }

  async hover(x: number, y: number): Promise<void> {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }

  async wheel(x: number, y: number, dx: number, dy: number): Promise<void> {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: dx, deltaY: dy });
  }

  /**
   * Drag from one point to another. HTML5 drag-and-drop doesn't start from synthetic
   * mouse events, so drags are intercepted and replayed as drag events; libraries that
   * use plain mouse/pointer events get the mouse moves.
   */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<'html5' | 'pointer'> {
    this.dragData = null;
    await this.send('Input.setInterceptDrags', { enabled: true }).catch(() => {});
    try {
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 });
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        const x = from.x + ((to.x - from.x) * i) / steps;
        const y = from.y + ((to.y - from.y) * i) / steps;
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
        if (this.dragData) break;
        await new Promise((r) => setTimeout(r, 16));
      }
      if (this.dragData) {
        const data = this.dragData;
        for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
          await this.send('Input.dispatchDragEvent', { type, x: to.x, y: to.y, data });
        }
        await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 });
        return 'html5';
      }
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', clickCount: 1 });
      return 'pointer';
    } finally {
      this.dragData = null;
      await this.send('Input.setInterceptDrags', { enabled: false }).catch(() => {});
    }
  }

  async insertText(text: string): Promise<void> {
    await this.send('Input.insertText', { text });
  }

  async keyEvent(params: object): Promise<void> {
    await this.send('Input.dispatchKeyEvent', params);
  }
}

/** One-shot debugger use (full-page screenshots), reusing the task session if attached. */
export async function withDebugger<T>(tabId: number, fn: (send: Send) => Promise<T>): Promise<T> {
  const s = CdpSession.get(tabId);
  const wasAttached = s.attached;
  await s.attach();
  try {
    return await fn(s.send);
  } finally {
    if (!wasAttached) await s.release();
  }
}
