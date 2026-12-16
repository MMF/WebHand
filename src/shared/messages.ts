import type { HelpTopic, LPError } from './errors';
import type { ModelStatus } from '../agent/autoContext';
import type { ProviderConfig, Settings } from './settings';
import type { ChatStats, ModelInfo } from '../providers/types';
import type { TurnInput } from '../agent/loop';
import type { ApprovalDecision, PageContextView, ToolCallView, UploadedFile } from './chat';
import type { ActiveRecording } from '../background/recorder';

/**
 * Long-lived port between the side panel and the service worker. Streaming goes over it,
 * and while it is open Chrome keeps the worker alive.
 */
export const CHAT_PORT = 'webhand/chat';

export type PanelToWorker =
  | ({ type: 'chat/start' } & TurnInput)
  | { type: 'chat/stop'; requestId: string }
  | { type: 'approval/answer'; approvalId: string; decision: ApprovalDecision; file?: UploadedFile }
  | { type: 'user/answer'; questionId: string; answer: string }
  /** The user's answer to a page's JavaScript dialog, from its card. at: which dialog. */
  | { type: 'dialog/answer'; tabId: number; at: number; accept: boolean; text?: string }
  | { type: 'task/resume'; requestId: string }
  | { type: 'task/discard'; requestId: string }
  /** Close the tabs this task opened (button on its result). */
  | { type: 'tabs/close'; requestId: string }
  /** Workflow recording in a tab (the user's own actions). */
  | { type: 'record/start'; tabId: number }
  | { type: 'record/stop' }
  /** Keep-alive while a task runs. */
  | { type: 'ping' };

export type WorkerToPanel =
  | { type: 'chat/delta'; requestId: string; content?: string; thinking?: string }
  | { type: 'chat/context'; requestId: string; context: PageContextView }
  | { type: 'chat/tool'; requestId: string; tool: ToolCallView }
  /** answer: the answer alone, without what the agent did. unconfirmed: it claims something no tool result shows. */
  | { type: 'chat/done'; requestId: string; stats: ChatStats; answer?: string; unconfirmed?: boolean }
  | { type: 'chat/error'; requestId: string; error: LPError }
  /** Tabs the task opened that are open now. closed: how many a "Close them" click closed. */
  | { type: 'task/tabs'; requestId: string; open: { title: string; url: string }[]; closed?: number }
  /** A page the task read contains text that tries to instruct the assistant. */
  | { type: 'task/injection'; requestId: string; site: string; text: string }
  /** The kill switch fired (Alt+Shift+S). */
  | { type: 'killed' }
  /** A task was cut off by a worker restart and can be resumed. */
  | { type: 'task/interrupted'; requestId: string; userText: string; step: number }
  /** Recording finished: its steps (or null if none was running), or why it couldn't start. */
  | { type: 'record/stopped'; recording: ActiveRecording | null }
  | { type: 'record/error'; message: string };

/** One-shot request/response messages (chrome.runtime.sendMessage). */
export interface RpcMap {
  /** `provider` lets the settings page test settings before saving them. */
  'models/list': { req: { provider?: ProviderConfig }; res: ModelInfo[] };
  'models/describe': { req: { provider?: ProviderConfig; model: string }; res: ModelInfo };
  /** Context window and runner of a model, with the saved settings. */
  'models/status': { req: { model: string }; res: ModelStatus };
  /** Start the model test of settings.defaultModel; progress goes to shared/modelTests. */
  'models/test': { req: { settings: Settings }; res: true };
  'models/stopTest': { req: object; res: true };
}

export type RpcType = keyof RpcMap;
export type RpcRequest = { [K in RpcType]: { type: K } & RpcMap[K]['req'] }[RpcType];
export type RpcResponse<T> = { ok: true; value: T } | { ok: false; error: LPError };

export async function rpc<K extends RpcType>(
  type: K,
  req: RpcMap[K]['req'],
): Promise<RpcResponse<RpcMap[K]['res']>> {
  try {
    const res = (await chrome.runtime.sendMessage({ type, ...req })) as
      | RpcResponse<RpcMap[K]['res']>
      | undefined;
    return res ?? { ok: false, error: { code: 'UNKNOWN', message: 'No response from the background worker.' } };
  } catch (err) {
    return { ok: false, error: { code: 'UNKNOWN', message: err instanceof Error ? err.message : String(err) } };
  }
}

export function isRpcRequest(msg: unknown): msg is RpcRequest {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    'type' in msg &&
    ['models/list', 'models/describe', 'models/status', 'models/test', 'models/stopTest'].includes(String(msg.type))
  );
}

/** Open the settings page, optionally scrolled to a help section. */
export function openOptions(section?: HelpTopic): void {
  const url = chrome.runtime.getURL(`src/options/index.html${section ? `#${section}` : ''}`);
  void chrome.tabs.create({ url });
}
