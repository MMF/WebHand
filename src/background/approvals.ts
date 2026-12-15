import type { ApprovalDecision, UploadedFile } from '../shared/chat';

/**
 * Things the agent is waiting on the user for (approvals, ask_user questions), answered
 * from the side panel. A Stop resolves them as `null`.
 */
const pending = new Map<string, (v: unknown) => void>();

function waitFor<T>(id: string, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const done = (v: unknown) => {
      pending.delete(id);
      signal.removeEventListener('abort', onAbort);
      resolve(v as T | null);
    };
    const onAbort = () => done(null);
    signal.addEventListener('abort', onAbort, { once: true });
    pending.set(id, done);
  });
}

function answer(id: string, value: unknown): boolean {
  const r = pending.get(id);
  if (!r) return false;
  r(value);
  return true;
}

export interface ApprovalAnswer {
  decision: ApprovalDecision;
  file?: UploadedFile;
}

export async function waitForApproval(id: string, signal: AbortSignal): Promise<ApprovalAnswer> {
  return (await waitFor<ApprovalAnswer>(id, signal)) ?? { decision: 'deny' };
}

export const answerApproval = (id: string, a: ApprovalAnswer) => answer(id, a);

/** The user's reply to ask_user, or null if the task was stopped. */
export const waitForUserAnswer = (id: string, signal: AbortSignal) => waitFor<string>(id, signal);

export const answerUser = (id: string, text: string) => answer(id, text);
