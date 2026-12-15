import { LocalPilotError } from '../shared/errors';

type Send = <R>(method: string, params?: object) => Promise<R>;

/** A JavaScript dialog (alert/confirm/prompt/beforeunload) blocking the page. */
export interface PageDialog {
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
  message: string;
  defaultPrompt?: string;
  url: string;
}

/**
 * One debugger session per tab for the length of a task: trusted mouse/keyboard input
 * (Input.*) and network activity tracking (for "wait until the page settles").
 * Chrome shows a "LocalPilot started debugging this browser" bar while attached.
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

  private static listen(): void {
    if (CdpSession.listening) return;
    CdpSession.listening = true;
    chrome.debugger.onEvent.addListener((source, method, params) => {
      const s = source.tabId !== undefined ? CdpSession.sessions.get(source.tabId) : undefined;
      if (s) s.onEvent(method, (params ?? {}) as Record<string, unknown>);
    });
    chrome.debugger.onDetach.addListener((source, reason) => {
      const s = source.tabId !== undefined ? CdpSession.sessions.get(source.tabId) : undefined;
      if (s) {
        s.attached = false;
        s.detachReason = reason;
        s.inflight.clear();
        s.dialog = null;
      }
    });
  }

  async attach(): Promise<void> {
    if (this.attached) return;
    const target = { tabId: this.tabId };
    try {
      await chrome.debugger.attach(target, '1.3');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already attached/i.test(msg) && !this.detachReason) {
        // Attached by us in an earlier worker lifetime: reuse it.
      } else {
        throw new LocalPilotError({
          code: 'DEBUGGER_REFUSED',
          message: /already attached/i.test(msg)
            ? 'Another debugger (e.g. DevTools) is attached to this tab, so LocalPilot used page events instead of trusted input.'
            : 'Chrome would not let LocalPilot attach its debugger to this page (chrome:// pages and the Web Store are off limits).',
          detail: msg,
        });
      }
    }
    this.attached = true;
    this.detachReason = undefined;
    await this.send('Network.enable', { maxTotalBufferSize: 1_000_000 }).catch(() => {});
    // Console + uncaught errors (Runtime) and browser log entries (Log replays what it has).
    await this.send('Runtime.enable').catch(() => {});
    await this.send('Log.enable').catch(() => {});
    // Page events report JavaScript dialogs, which would otherwise freeze the agent.
    await this.send('Page.enable').catch(() => {});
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

  async handleDialog(accept: boolean, promptText?: string): Promise<void> {
    await this.send('Page.handleJavaScriptDialog', { accept, ...(promptText !== undefined ? { promptText } : {}) });
    this.dialog = null;
  }

  async detach(): Promise<void> {
    if (!this.attached) return;
    this.attached = false;
    await chrome.debugger.detach({ tabId: this.tabId }).catch(() => {});
  }

  send: Send = async <R>(method: string, params?: object) => {
    if (!this.attached) await this.attach();
    return (await chrome.debugger.sendCommand({ tabId: this.tabId }, method, params)) as R;
  };

  private onEvent(method: string, p: Record<string, unknown>): void {
    if (method === 'Page.javascriptDialogOpening') {
      const type = p.type as PageDialog['type'];
      this.dialog = { type, message: String(p.message ?? ''), url: String(p.url ?? ''), ...(type === 'prompt' ? { defaultPrompt: String(p.defaultPrompt ?? '') } : {}) };
      for (const w of this.dialogWaiters) w(this.dialog);
      this.dialogWaiters.clear();
      return;
    }
    if (method === 'Page.javascriptDialogClosed') {
      this.dialog = null;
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
    if (!wasAttached) await s.detach();
  }
}
