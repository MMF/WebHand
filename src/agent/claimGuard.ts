/**
 * Checks what the model says it did against what its tool calls did in this task. A model
 * once answered "All the tabs I opened have already been closed" with 25 of them open.
 *
 * An extra layer on top of claims.ts, which works in any language. English phrasing only, and
 * deliberately narrow: statements about the agent's own actions
 * on tabs, files and messages, not facts it read on a page ("the file was created in May").
 */
export interface Evidence {
  /** Tabs that tool results in this task confirmed closed. */
  tabsClosed: number;
  /** A tool listed the open tabs in this task. */
  tabsListed: boolean;
  /** A tool that can create, send or change something ran and had an effect. */
  acted: boolean;
  /** Tabs that opened during this task's calls. */
  tabsOpened: number;
  /** Successful calls per tool, without those that changed nothing. */
  tools: Record<string, number>;
  /** Messages of the JavaScript dialogs that opened. */
  dialogs: string[];
  /** Typed or sent text that would run as script and open a dialog: the message expected, or null if it can't be told. */
  payloads: (string | null)[];
  /** What actions typed and what their results showed: where a claimed name must appear. */
  seen: string;
}

export const noEvidence = (): Evidence => ({ tabsClosed: 0, tabsListed: false, acted: false, tabsOpened: 0, tools: {}, dialogs: [], payloads: [], seen: '' });

/** Tools whose success can back up "created", "sent", "uploaded"… */
const EFFECT_TOOLS = new Set(['click', 'type', 'key_press', 'form_input', 'drag', 'upload_file', 'handle_dialog', 'download', 'run_js', 'record_gif', 'tabs_create']);

/** Their success says nothing about the user's task. */
const SILENT = new Set(['done', 'notes', 'more_tools', 'update_plan', 'ask_user']);

/** Add what one successful tool result proves. */
export function addEvidence(ev: Evidence, tool: string, result: { changed?: boolean; closedTabs?: number; content?: string }, call: { args?: Record<string, unknown>; openedTabs?: number } = {}): void {
  ev.tabsClosed += result.closedTabs ?? 0;
  if (tool === 'tabs_list' || tool === 'tabs_close_all_opened') ev.tabsListed = true;
  ev.tabsOpened += call.openedTabs ?? 0;
  if (result.changed === false || SILENT.has(tool)) return;
  ev.tools[tool] = (ev.tools[tool] ?? 0) + 1;
  if (!EFFECT_TOOLS.has(tool)) return;
  ev.acted = true;
  ev.payloads = [...ev.payloads, ...payloadsIn(call.args ?? {})].slice(-50);
  ev.seen = `${ev.seen}\n${JSON.stringify(call.args ?? {})}\n${result.content ?? ''}`.slice(-60_000);
}

const SCRIPT = /\b(?:alert|confirm|prompt)\b|<\w[^>]*\son\w+\s*=|<script|javascript:/i;

/** The dialogs that script in these arguments would open. */
export function payloadsIn(args: Record<string, unknown>): (string | null)[] {
  const found: (string | null)[] = [];
  const visit = (v: unknown, key = ''): void => {
    if (v && typeof v === 'object') return Object.entries(v).forEach(([k, x]) => visit(x, k));
    if (typeof v !== 'string' || key === 'reason') return;
    let text = v;
    try {
      text = decodeURIComponent(v.replace(/\+/g, ' '));
    } catch {
      /* not URL-encoded */
    }
    const calls = [...text.matchAll(/\b(?:alert|confirm|prompt)\s*(?:\(|`)\s*(?:(['"`])([^'"`]*)\1?|(-?[\d.]+)\s*\)|[^)]*)/gi)];
    for (const c of calls) found.push(c[2] ?? c[3] ?? null);
    if (!calls.length && SCRIPT.test(text)) found.push(null);
  };
  visit(args);
  return found;
}

const PAYLOAD = /\b(?:payloads?|xss|exploits?|cross-site scripting|script injection)\b/i;
const FIRED = /\b(?:alert|confirm|dialog|pop-?up|payload|xss|exploit|injection|script)\b[^.!?]*\b(?:fired|worked|works|triggered|executed|ran|succeeded|successful|popped|confirmed)\b|\b(?:triggered|fired|executed|popped)\b[^.!?]*\b(?:alert|dialog|payload|xss|exploit)\b/i;
const NOT_FIRED = /\b(?:not|never|no|without|failed|fails|would|could|should|might|may|will|whether|before|cannot)\b|n['’]t\b/i;

/** Why "the payload worked" isn't shown by the dialogs of this task, or null if one of them fits. */
export function unprovenPayload(ev: Evidence): string | null {
  const seen = ev.dialogs.length ? `the only JavaScript dialogs in this task said ${titles([...new Set(ev.dialogs)])}` : '';
  if (!seen) return 'no JavaScript dialog opened in this task, so nothing shows that the payload ran';
  if (!ev.payloads.length) return `${seen}, and no tool call in this task entered a payload: the page opened them itself`;
  if (ev.payloads.some((p) => p === null || ev.dialogs.includes(p))) return null;
  return `${seen}, not ${titles([...new Set(ev.payloads as string[])])}: they are not from your payload`;
}

export interface OpenTabs {
  /** Titles of tabs WebHand opened that are still open. */
  opened: string[];
  /** Titles of tabs in the WebHand group with no record of who opened them. */
  unknown: string[];
}

const ADV = String.raw`(?:(?:just|now|also|already|successfully|all|then|both)\s+)*`;
const BY_ME = String.raw`\bI(?:\s+have|['’]ve)?\s+${ADV}`;
const LEADING = String.raw`^\W*(?:(?:all\s+)?done\W+)?${ADV}`;
const CLOSED = new RegExp(String.raw`(?:${BY_ME}|${LEADING}|\band\s+${ADV}|\b(?:have|has|were|was|are|is)\s+${ADV}(?:been\s+)?${ADV})closed\b`, 'i');
const VERBS = '(?:created|sent|uploaded|downloaded|deleted|submitted|saved)';
const THINGS = /\b(files?|documents?|docs?|folders?|spreadsheets?|workbooks?|presentations?|e-?mails?|messages?|repl(?:y|ies)|invit(?:e|ation)s?|attachments?|forms?|events?|issues?|posts?|tabs?)\b/i;
const DID = new RegExp(`${BY_ME}${VERBS}\\b`, 'i');
/** A done summary describes the agent's own work, so "Created…" and "has been sent" count too. */
const DID_REPORT = new RegExp(String.raw`(?:${BY_ME}|${LEADING}|\b(?:has|have)\s+${ADV}been\s+${ADV}|\bsuccessfully\s+)${VERBS}\b`, 'i');
const NOT_A_CLAIM = /\?\s*$|^\W*(?:no|none|neither)\b|\b(?:if|unless|until|once)\b/i;

const titles = (list: string[]) => `${list.slice(0, 8).map((t) => `"${t}"`).join(', ')}${list.length > 8 ? ` and ${list.length - 8} more` : ''}`;
const tabsAre = (n: number) => `${n} tab${n === 1 ? ' is' : 's are'}`;

/** Why a statement in `text` isn't backed by this task's tool results, or null if all is well. */
export function unprovenClaim(text: string, ev: Evidence, open: OpenTabs, opts: { report: boolean }): string | null {
  const own = text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
    .replace(/`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g, 'it');
  for (const sentence of own.split(/(?<=[.!?])\s+|\n+/)) {
    if (NOT_A_CLAIM.test(sentence)) continue;
    // Only where payloads are the subject: elsewhere "the alert fired" can be a fact on the page.
    if (FIRED.test(sentence) && !NOT_FIRED.test(sentence) && !ev.tools.run_js && (ev.payloads.length > 0 || PAYLOAD.test(text))) {
      const why = unprovenPayload(ev);
      if (why) return why;
    }
    if (/\btabs?\b/i.test(sentence) && CLOSED.test(sentence)) {
      if (ev.tabsClosed === 0) {
        const left = [...open.opened, ...open.unknown];
        if (left.length) return `no tool call in this task closed a tab, and ${tabsAre(left.length)} still open in the WebHand group: ${titles(left)}`;
        if (!ev.tabsListed) return 'no tool call in this task closed a tab or checked which tabs are open';
        continue;
      }
      if (/\b(?:all|every|everything)\b/i.test(sentence) && open.opened.length) return `${tabsAre(open.opened.length)} still open that WebHand opened: ${titles(open.opened)}`;
      const said = Number(/\bclosed\s+(?:all\s+)?(?:the\s+)?(\d+)\b/i.exec(sentence)?.[1] ?? 0);
      if (said > ev.tabsClosed) return `tool calls in this task closed ${ev.tabsClosed} tab${ev.tabsClosed === 1 ? '' : 's'}, not ${said}`;
    }
    if (!ev.acted && THINGS.test(sentence) && (opts.report ? DID_REPORT : DID).test(sentence)) {
      return `no tool call in this task did this: "${sentence.trim().slice(0, 160)}"`;
    }
  }
  return null;
}
