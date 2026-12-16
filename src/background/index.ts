import { createProvider } from '../providers';
import { toLPError } from '../shared/errors';
import { CHAT_PORT, isRpcRequest, type RpcRequest, type RpcResponse, type WorkerToPanel } from '../shared/messages';
import { getSettings } from '../shared/settings';
import { CdpSession } from './cdp';
import { handleChatPort, isBusy, stopAll } from './chatSession';
import './contextMenu';
import { watchTabs } from '../agent/tabRegistry';
import { modelStatus } from '../agent/autoContext';
import { stopBridge } from './mcpBridge';
import { stopModelTest, testModel, watchDefaultModel } from './modelTester';
import { recordStep } from './recorder';
import { runSchedule } from './scheduler';
import type { RecordedStep } from '../shared/recordings';

watchTabs();
CdpSession.listen();
watchDefaultModel(isBusy);

const panelPorts = new Set<chrome.runtime.Port>();

// Clicking the toolbar icon opens the side panel. Set on every worker start, not just on
// install, so it survives Chrome restarts.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') void chrome.runtime.openOptionsPage();
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== CHAT_PORT) return;
  panelPorts.add(port);
  port.onDisconnect.addListener(() => panelPorts.delete(port));
  handleChatPort(port);
});

/** Kill switch: Alt+Shift+S, or the Stop button on the page's glow. */
function killSwitch(): void {
  stopAll();
  stopBridge();
  stopModelTest();
  const msg: WorkerToPanel = { type: 'killed' };
  for (const p of panelPorts) p.postMessage(msg);
}

chrome.commands.onCommand.addListener((command) => {
  if (command === 'kill-switch') killSwitch();
});

chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
  const type = typeof msg === 'object' && msg !== null ? (msg as { type?: unknown }).type : undefined;
  if (type === 'agent/stop' && sender.tab) {
    killSwitch();
    return false;
  }
  if (type === 'record/step' && sender.tab?.id !== undefined) {
    void recordStep(sender.tab.id, (msg as { step: Omit<RecordedStep, 'at' | 'thumb'> }).step);
    return false;
  }
  // "Run now" from the settings page (extension pages only, never content scripts).
  if (type === 'schedule/run' && sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''))) {
    void runSchedule(String((msg as { id?: unknown }).id));
    sendResponse(true);
    return false;
  }
  if (!isRpcRequest(msg)) return false;
  void handleRpc(msg).then(sendResponse);
  return true; // async response
});

async function handleRpc(msg: RpcRequest): Promise<RpcResponse<unknown>> {
  try {
    const signal = AbortSignal.timeout(15_000);
    const provider = async () => createProvider(('provider' in msg ? msg.provider : undefined) ?? (await getSettings()).provider);
    switch (msg.type) {
      case 'models/status':
        return { ok: true, value: await modelStatus(msg.model, await getSettings()) };
      case 'models/test':
        void testModel(msg.settings);
        return { ok: true, value: true };
      case 'models/stopTest':
        stopModelTest();
        return { ok: true, value: true };
      case 'models/list':
        return { ok: true, value: await (await provider()).listModels(signal) };
      case 'models/describe':
        return { ok: true, value: await (await provider()).describeModel(msg.model, signal) };
    }
  } catch (err) {
    const e = toLPError(err);
    // A timeout on a one-shot call means the server is hanging, not that the user stopped it.
    if (e.code === 'ABORTED') return { ok: false, error: { code: 'PROVIDER_UNREACHABLE', message: 'The model server did not answer within 15 s.' } };
    return { ok: false, error: e };
  }
}
