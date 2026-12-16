import { startRecording, stopRecording } from './recorder';
import { resumeTask, runTurn } from '../agent/loop';
import { closeTabs, tabsOpenedBy } from '../agent/tabRegistry';
import { taskStore } from '../agent/taskStore';
import { toLPError } from '../shared/errors';
import type { PanelToWorker, WorkerToPanel } from '../shared/messages';
import { answerApproval, answerUser } from './approvals';
import { CdpSession } from './cdp';
import { stopModelTest } from './modelTester';

/** Every in-flight request across all panels, so the kill switch can stop them all. */
const active = new Map<string, AbortController>();

/**
 * A fresh worker has no running task, so a task saved as "running" was cut off when
 * Chrome suspended the previous worker: offer to resume it.
 */
const interrupted = taskStore.markInterrupted().catch(() => null);

export const isBusy = (): boolean => active.size > 0;

export function stopAll(): number {
  const n = active.size;
  for (const ctrl of active.values()) ctrl.abort();
  active.clear();
  void CdpSession.detachAll();
  return n;
}

async function answerDialog({ tabId, at, accept, text }: { tabId: number; at: number; accept: boolean; text?: string }): Promise<void> {
  const session = CdpSession.get(tabId);
  // Never answer a newer dialog than the one the user was looking at.
  if ((await session.current())?.at === at) await session.handleDialog(accept, text, 'user');
}

export function handleChatPort(port: chrome.runtime.Port): void {
  const mine = new Set<string>();
  let connected = true;

  const send = (msg: WorkerToPanel) => {
    if (connected) port.postMessage(msg);
  };

  void interrupted.then(async () => {
    const t = await taskStore.load();
    if (t?.status === 'interrupted' && !active.has(t.requestId)) {
      send({ type: 'task/interrupted', requestId: t.requestId, userText: t.input.userText, step: t.step });
    }
  });

  port.onDisconnect.addListener(() => {
    connected = false;
    for (const id of mine) {
      active.get(id)?.abort();
      active.delete(id);
    }
  });

  const start = (requestId: string, run: (signal: AbortSignal) => Promise<void>) => {
    stopModelTest();
    const ctrl = new AbortController();
    active.set(requestId, ctrl);
    mine.add(requestId);
    void run(ctrl.signal)
      .catch((err: unknown) => send({ type: 'chat/error', requestId, error: toLPError(err) }))
      .finally(() => {
        active.delete(requestId);
        mine.delete(requestId);
      });
  };

  port.onMessage.addListener((msg: PanelToWorker) => {
    switch (msg.type) {
      case 'ping':
        return; // receiving a message keeps the worker alive during a task
      case 'chat/stop':
        active.get(msg.requestId)?.abort();
        return;
      case 'approval/answer':
        answerApproval(msg.approvalId, { decision: msg.decision, file: msg.file });
        return;
      case 'user/answer':
        answerUser(msg.questionId, msg.answer);
        return;
      case 'dialog/answer':
        void answerDialog(msg).catch((err: unknown) => console.warn('[WebHand] could not answer the dialog:', err));
        return;
      case 'chat/start': {
        const { type: _type, ...input } = msg;
        start(msg.requestId, (signal) => runTurn(input, signal, send));
        return;
      }
      case 'task/resume':
        start(msg.requestId, async (signal) => {
          const t = await taskStore.load();
          if (!t || t.requestId !== msg.requestId) throw new Error('That task is no longer available to resume.');
          await resumeTask(t, signal, send);
        });
        return;
      case 'task/discard':
        void taskStore.clear(msg.requestId);
        return;
      case 'tabs/close':
        void (async () => {
          const { closed } = await closeTabs((await tabsOpenedBy(msg.requestId)).map((t) => t.id));
          const open = (await tabsOpenedBy(msg.requestId)).map(({ title, url }) => ({ title, url }));
          send({ type: 'task/tabs', requestId: msg.requestId, open, closed: closed.length });
        })().catch((err: unknown) => console.warn('[WebHand] could not close tabs:', err));
        return;
      case 'record/start':
        startRecording(msg.tabId).catch((err: unknown) => send({ type: 'record/error', message: toLPError(err).message }));
        return;
      case 'record/stop':
        void stopRecording().then((recording) => send({ type: 'record/stopped', recording }));
        return;
    }
  });
}
