import { createProvider } from '../providers';
import { LocalPilotError, toLPError } from '../shared/errors';
import type { PanelToWorker, WorkerToPanel } from '../shared/messages';
import { getSettings } from '../shared/settings';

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
      void run(msg, ctrl.signal, send).finally(() => {
        active.delete(msg.requestId);
        mine.delete(msg.requestId);
      });
    }
  });
}

async function run(
  msg: Extract<PanelToWorker, { type: 'chat/start' }>,
  signal: AbortSignal,
  send: (m: WorkerToPanel) => void,
): Promise<void> {
  const { requestId } = msg;
  try {
    if (!msg.model) {
      throw new LocalPilotError({
        code: 'NO_MODEL_SELECTED',
        message: 'Pick a model first (top of the panel), or set a default in the options page.',
        help: 'provider',
      });
    }
    const settings = await getSettings();
    const provider = createProvider(settings.provider);
    const stream = provider.chat({
      model: msg.model,
      messages: msg.messages,
      temperature: settings.temperature,
      numCtx: settings.numCtx,
      signal,
    });
    for await (const chunk of stream) {
      if (chunk.type === 'content') send({ type: 'chat/delta', requestId, content: chunk.text });
      else if (chunk.type === 'thinking') send({ type: 'chat/delta', requestId, thinking: chunk.text });
      else send({ type: 'chat/done', requestId, stats: chunk.stats });
    }
  } catch (err) {
    send({ type: 'chat/error', requestId, error: toLPError(err) });
  }
}
