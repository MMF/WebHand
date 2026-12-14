import { runTurn } from '../agent/loop';
import { toLPError } from '../shared/errors';
import type { PanelToWorker, WorkerToPanel } from '../shared/messages';

/** Every in-flight request across all panels, so the kill switch can stop them all. */
const active = new Map<string, AbortController>();

export function stopAll(): number {
  const n = active.size;
  for (const ctrl of active.values()) ctrl.abort();
  active.clear();
  return n;
}

export function handleChatPort(port: chrome.runtime.Port): void {
  const mine = new Set<string>();
  let connected = true;

  const send = (msg: WorkerToPanel) => {
    if (connected) port.postMessage(msg);
  };

  port.onDisconnect.addListener(() => {
    connected = false;
    for (const id of mine) {
      active.get(id)?.abort();
      active.delete(id);
    }
  });

  port.onMessage.addListener((msg: PanelToWorker) => {
    if (msg.type === 'chat/stop') {
      active.get(msg.requestId)?.abort();
      return;
    }
    if (msg.type === 'chat/start') {
      const ctrl = new AbortController();
      active.set(msg.requestId, ctrl);
      mine.add(msg.requestId);
      const { type: _type, ...input } = msg;
      void runTurn(input, ctrl.signal, send)
        .catch((err: unknown) => send({ type: 'chat/error', requestId: msg.requestId, error: toLPError(err) }))
        .finally(() => {
          active.delete(msg.requestId);
          mine.delete(msg.requestId);
        });
    }
  });
}
