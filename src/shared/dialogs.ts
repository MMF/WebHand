/** JavaScript dialogs (alert, confirm, prompt, "leave page?"): what is recorded and how it is reported. */

export interface PageDialog {
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
  message: string;
  defaultPrompt?: string;
  url: string;
  /** When it opened; also tells two dialogs apart. */
  at: number;
  /** The agent's last action before it opened, e.g. `click ref=12`. */
  after?: string;
  /** Chrome refuses an answer from WebHand (its debugger was detached meanwhile): only the user can give one. */
  userOnly?: boolean;
}

export interface ClosedDialog {
  type: PageDialog['type'];
  message: string;
  after?: string;
  /** Missing when it was closed while WebHand wasn't attached. */
  result?: 'OK' | 'Cancel';
  /** What was entered in a prompt. */
  userInput?: string;
  closedBy: 'agent' | 'user';
  at: number;
}

/** Kept per tab in session storage: survives a worker restart, and the panel shows `open` as a card. */
export interface DialogRecord {
  open?: PageDialog;
  last?: ClosedDialog;
  /** Closed by the user and not yet reported to the model. */
  untold?: ClosedDialog[];
}

const KEY = 'dialog/';
export const dialogKey = (tabId: number): string => `${KEY}${tabId}`;
export const dialogTab = (key: string): number | null => (key.startsWith(KEY) ? Number(key.slice(KEY.length)) : null);

const quote = (s: string) => JSON.stringify(s.length > 1000 ? `${s.slice(0, 1000)}…` : s);
const kind = (type: PageDialog['type']) => (type === 'beforeunload' ? '"Leave this page?" (beforeunload)' : type);
const named = (d: Pick<PageDialog, 'type' | 'message'>) => `${kind(d.type)}${d.message ? ` ${quote(d.message)}` : ''}`;

/** Pages open dialogs on timers and for their own reasons: a dialog alone proves nothing. */
const origin = (d: Pick<PageDialog, 'type' | 'after'>) =>
  d.type === 'beforeunload' ? '' : `It was opened by the page${d.after ? ` after ${d.after}` : ''}; this is not proof that your own input ran.`;

const join = (parts: (string | false)[]) => parts.filter(Boolean).join(' ');

export function describeDialog(d: PageDialog): string {
  return join([
    `A JavaScript ${kind(d.type)} dialog is open${d.message ? `: ${quote(d.message)}` : ''}.`,
    origin(d),
    d.type === 'prompt' && `It asks for text (default ${quote(d.defaultPrompt ?? '')}).`,
    d.userOnly
      ? 'The page is frozen until it is answered, and Chrome no longer accepts an answer from WebHand. Ask the user with ask_user to answer it on the page, then continue.'
      : 'The page is frozen until it is handled: call handle_dialog with action "accept" or "dismiss".',
  ]);
}

/** News for the model: the user closed a dialog. `free`: no other dialog is open now. */
export function describeClosed(c: ClosedDialog, free = true): string {
  return join([
    `The user answered the ${named(c)} themselves (${c.result ?? 'WebHand did not see which button'}).`,
    origin(c),
    free && 'The page is unblocked. Continue.',
  ]);
}

/** Reply to handle_dialog when nothing is open any more. */
export function alreadyClosed(c: ClosedDialog): string {
  const time = new Date(c.at).toLocaleTimeString('en-GB');
  const by = c.closedBy === 'user' ? 'Already closed by the user' : 'No dialog is open. The last one was already answered by you';
  return join([`${by} (${c.result ?? 'button not seen'}) at ${time}: ${named(c)}.`, origin(c), 'The page is not blocked. Continue.']);
}
