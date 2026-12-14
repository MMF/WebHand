import { LocalPilotError } from '../shared/errors';

/**
 * Minimal chrome.debugger helper. Phase 2 only needs it for full-page screenshots; phase 3
 * turns this into a long-lived session for trusted input, console and network.
 */
export async function withDebugger<T>(tabId: number, fn: (send: <R>(method: string, params?: object) => Promise<R>) => Promise<T>): Promise<T> {
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new LocalPilotError({
      code: 'DEBUGGER_REFUSED',
      message: /already attached/i.test(msg)
        ? 'Another debugger (e.g. DevTools) is attached to this tab. Close DevTools and try again.'
        : 'Chrome would not let LocalPilot attach its debugger to this page (chrome:// pages and the Web Store are off limits).',
      detail: msg,
    });
  }
  const send = <R>(method: string, params?: object) => chrome.debugger.sendCommand(target, method, params) as Promise<R>;
  try {
    return await fn(send);
  } finally {
    await chrome.debugger.detach(target).catch(() => {});
  }
}
