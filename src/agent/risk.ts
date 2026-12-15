import type { ElementInfo } from '../shared/pageProtocol';
import type { ApprovalReason } from '../tools/types';

/**
 * How risky an action is:
 *  - read: looks only (read_page, find, screenshot, scroll, wait)
 *  - open: navigates or opens things (links, rows, menus, tabs): never asks
 *  - change: enters or changes data (typing, form fields, form submits): asks in "Ask" mode
 *  - sensitive: delete, share, move, send, purchase, download…: ALWAYS asks, in every mode
 */
export type RiskLevel = 'read' | 'open' | 'change' | 'sensitive';

export interface Risk {
  level: RiskLevel;
  category?: ApprovalReason;
  /** Plain-language description for the approval card. */
  summary: string;
}

const SENSITIVE: [ApprovalReason, RegExp][] = [
  ['delete', /\b(delete|remove|trash|erase|discard|destroy|purge|empty (the )?recycle|permanently)\b/i],
  ['share', /\b(share|invite|grant access|give access|copy link|send link|manage access|add people|stop sharing)\b/i],
  ['move', /\b(move( to| here)?|cut)\b/i],
  ['purchase', /\b(buy|purchase|pay( now)?|place (your |the )?order|check ?out|subscribe|complete (purchase|order)|confirm (payment|order|purchase)|order now|add payment)\b/i],
  ['send-message', /\b(send|post|publish|reply( all)?|forward|tweet|submit comment|comment)\b/i],
  ['download', /\bdownload\b/i],
];

/** Buttons that confirm whatever the surrounding dialog is about. */
const CONFIRM = /^(ok|okay|yes|confirm|continue|done|apply|submit|save|send|proceed|agree|accept|i understand)\b/i;
const DISMISS = /^(cancel|close|no|back|not now|dismiss|keep|skip)\b/i;
const COMPOSER = /\b(message|reply|comment|chat|write|compose|post|tweet|email body|to:)\b/i;

export function category(text: string): ApprovalReason | undefined {
  for (const [cat, re] of SENSITIVE) if (re.test(text)) return cat;
  return undefined;
}

const q = (s: string) => `"${s.length > 60 ? `${s.slice(0, 59)}…` : s}"`;

function where(info: ElementInfo): string {
  if (info.rowName) return ` on ${q(info.rowName)}`;
  if (info.dialogName) return ` in ${q(info.dialogName)}`;
  return '';
}

export function classifyClick(info: ElementInfo): Risk {
  const label = `${info.role} ${q(info.name)}`;
  // A generic confirm inside a dialog inherits the dialog's purpose ("Delete 1 item?" → OK).
  if (info.dialogName && !DISMISS.test(info.name) && (CONFIRM.test(info.name) || !info.name)) {
    const cat = category(info.dialogName);
    if (cat) return { level: 'sensitive', category: cat, summary: `Click ${label} to confirm ${q(info.dialogName)}` };
  }
  if (!DISMISS.test(info.name)) {
    const cat = info.download ? 'download' : category(info.name);
    if (cat) return { level: 'sensitive', category: cat, summary: `Click ${label}${where(info)}` };
    if (info.isSubmit && info.pageHasPaymentFields) return { level: 'sensitive', category: 'payment', summary: `Submit the payment form with ${label}` };
  }
  if (info.isSubmit) return { level: 'change', summary: `Submit the form${info.formName ? ` ${q(info.formName)}` : ''} with ${label}` };
  if (info.inForm && info.editable) return { level: 'change', summary: `Change ${label}` };
  return { level: 'open', summary: `Click ${label}${where(info)}` };
}

export function classifyType(info: ElementInfo, text: string, submit: boolean): Risk {
  if (info.isPassword) return { level: 'sensitive', category: 'password', summary: `Type into the password field ${q(info.name)}` };
  const preview = text.length > 80 ? `${text.slice(0, 79)}…` : text;
  if (submit && (COMPOSER.test(`${info.name} ${info.dialogName ?? ''}`) || (info.editable && info.tag !== 'input'))) {
    return { level: 'sensitive', category: 'send-message', summary: `Type ${q(preview)} into ${q(info.name)} and send it` };
  }
  return { level: 'change', summary: `Type ${q(preview)} into ${info.role} ${q(info.name)}${submit ? ' and press Enter' : ''}` };
}

export function classifyKey(keys: string, focused: ElementInfo | null): Risk {
  const k = keys.toLowerCase();
  const main = k.split('+').pop() ?? k;
  if ((main === 'delete' || main === 'backspace') && !focused?.editable) {
    return { level: 'sensitive', category: 'delete', summary: `Press ${keys} (may delete the selected item${focused?.rowName ? ` ${q(focused.rowName)}` : ''})` };
  }
  if ((main === 'enter' || main === 'return') && focused?.editable) {
    if (COMPOSER.test(`${focused.name} ${focused.dialogName ?? ''}`) || (focused.tag !== 'input' && focused.tag !== 'select')) {
      return { level: 'sensitive', category: 'send-message', summary: `Press ${keys} in ${q(focused.name)} (may send a message)` };
    }
    return { level: 'change', summary: `Press ${keys} in ${q(focused.name)} (may submit the form)` };
  }
  if (focused?.editable) return { level: 'change', summary: `Press ${keys} in ${q(focused.name)}` };
  return { level: 'open', summary: `Press ${keys}` };
}
