import type { Infer, ObjectSchema } from '../shared/schema';
import type { LPError } from '../shared/errors';
import type { PageSnapshot, PageText, SnapshotOptions } from '../shared/pageProtocol';
import type { Settings } from '../shared/settings';
import type { ActionDriver } from '../background/actions';
import type { PlanStep, UploadedFile } from '../shared/chat';

/** Arguments as they arrive from the model, after runtime validation against `schema`. */
export type ToolArgs = Record<string, unknown>;

/** Why an action needs the user's explicit go-ahead. */
export type ApprovalReason =
  | 'site-permission' // site is in "Ask before acting" mode
  | 'payment' // submit on a payment / checkout page
  | 'purchase'
  | 'send-message' // sending a message or email
  | 'delete'
  | 'share'
  | 'move'
  | 'change' // entering or changing data on a site in "Ask before acting" mode
  | 'download'
  | 'run-js'
  | 'upload'
  | 'tab-limit' // opening more tabs than the limit in settings
  | 'close-tabs' // closing tabs that may be the user's
  | 'password'; // never auto-filled: the user types it themselves

export interface ApprovalRequest {
  reason: ApprovalReason;
  /**
   * sensitive: always asks, whatever the site mode. change: asks only in "Ask before
   * acting" mode (and can be allowed for the rest of the task).
   */
  level: 'change' | 'sensitive';
  /** Plain-language description of what will happen, shown in the approval card. */
  summary: string;
  /** Element ref to highlight on the page while the user decides. */
  targetRef?: number;
  /** Name of the dialog the target is in: follow-up confirmations there can be covered. */
  dialog?: string;
  /** upload_file: the user must pick the file in the panel. */
  needsFile?: { hint: string };
  /** sensitive, but the user may allow it for the rest of the task (tab limit). */
  allowTask?: boolean;
}

export interface ToolImage {
  mimeType: 'image/jpeg' | 'image/png';
  /** Base64 without the data: prefix. */
  data: string;
  width: number;
  height: number;
}

export type ToolResult =
  | {
      ok: true;
      /** What the model sees. Page-derived text is wrapped in untrusted-content delimiters. */
      content: string;
      /** One-line version used when older results are summarized to save context. */
      summary?: string;
      /** Screenshot: sent to vision models, otherwise shown only in the UI. */
      image?: ToolImage;
      /** Small preview for the activity card. */
      thumb?: ToolImage;
      /** Content includes a full page outline; older ones are compacted to `summary`. */
      pageState?: boolean;
      /** For verification-aware loop detection: did the page change? */
      changed?: boolean;
      /** Structured payload for the UI (e.g. extract_table rows). Not sent to the model. */
      data?: unknown;
      /** A file for the user to download from the card (record_gif). */
      file?: { name: string; dataUrl: string };
      /** What showed the action worked (new tab, new items…), for the creation guard. */
      evidence?: string;
      /** Tabs this call closed, confirmed gone (evidence for claimGuard). */
      closedTabs?: number;
      /** done: the task is finished; end the loop. */
      final?: { summary: string; result?: string; unconfirmed?: boolean };
      /** update_plan: the new checklist. */
      plan?: PlanStep[];
    }
  | { ok: false; error: LPError };

export interface ScreenshotOptions {
  fullPage?: boolean;
  /** Crop to a viewport box (CSS px). */
  region?: { x: number; y: number; width: number; height: number };
  /** Keep device-pixel resolution (zoom) instead of downscaling to screenshotMaxWidth. */
  fullRes?: boolean;
  /** Crop to one element (scrolled into view first). */
  ref?: number;
  /** Draw numbered boxes matching element refs (set-of-marks). */
  marks?: boolean;
}

export interface ScreenshotResult {
  /** Downscaled to settings.screenshotMaxWidth, for the model. */
  image: ToolImage;
  /** Small version for the side panel. */
  thumb: ToolImage;
  area: string;
  note?: string;
}

/** Read access to the agent's current tab (content script + screenshots). */
export interface PageDriver {
  readonly tabId: number;
  /** Fresh tab info (URL/title change as the agent navigates). */
  getTab(): Promise<chrome.tabs.Tab & { id: number }>;
  snapshot(options: SnapshotOptions): Promise<PageSnapshot>;
  text(maxChars: number): Promise<PageText>;
  /** durationMs 0 = until cleared. */
  highlight(refs: number[], label?: string, durationMs?: number): Promise<void>;
  clearHighlight(): Promise<void>;
  screenshot(options: ScreenshotOptions): Promise<ScreenshotResult>;
}

/**
 * Everything a tool may touch. Tools never reach for globals: this keeps them testable
 * and lets the loop enforce the tab-group boundary in one place.
 * Fields marked (phase N) are added when that phase lands.
 */
export interface ToolContext {
  /** The tab the agent is currently working in (always inside its own tab group). */
  tabId: number;
  /** Aborted by the Stop button / Alt+Shift+S / max steps. Tools must honour it. */
  signal: AbortSignal;
  settings: Settings;
  page: PageDriver;
  /** Trusted input with verification (observe → act → settle → observe). */
  act: ActionDriver;
  /** Set by the loop when the user approved with a file (upload_file). */
  approvedFile?: UploadedFile;
  /** Ask the user a question in the side panel and wait (ask_user). Null if stopped. */
  askUser(question: string, options?: string[]): Promise<string | null>;
  /** The agent's tabs (its own group): the starting tab plus tabs its actions opened. */
  tabs: AgentTabs;
  /** One-shot model call (no tools), e.g. extract_data. format = JSON Schema for structured output. */
  llm(req: { system: string; user: string; format?: Record<string, unknown> }): Promise<string>;
  /** record_gif: frames before/after each action while recording. */
  gif: { start(): Promise<void>; stop(filename?: string): Promise<{ name: string; dataUrl: string; frames: number; bytes: number } | null> };
  /** A scheduled run: nobody can approve or answer. */
  unattended: boolean;
  /** The user's request asks for several tabs. */
  wantsTabs?: boolean;
  /** more_tools: define these tools from the next request on; returns the ones that exist. */
  loadTools?(names: readonly string[]): string[];
  /** The notes tool's scratchpad for this task. */
  notes: { add(text: string): void; read(): string[] };
  /** Dual-model mode: describe an image with the vision model (main model can't see). */
  look?: (image: ToolImage, question?: string) => Promise<string>;
  /** The model can see images (screenshots go to it, not just to the UI). */
  vision: boolean;
}

export interface AgentTab {
  id: number;
  title: string;
  url: string;
  /** The tab the agent is working in now. */
  current: boolean;
  /** original: the user's own. unknown: in the WebHand group, but nothing records who opened it. */
  owner: 'original' | 'opened' | 'unknown';
  /** Opened (or first used) by the running task. */
  thisTask: boolean;
  /** The request of the task that opened it. */
  task?: string;
}

export interface ClosedTabs {
  /** Confirmed gone. */
  closed: AgentTab[];
  /** Asked to close, still open. */
  failed: AgentTab[];
  /** Left alone on purpose. */
  kept: AgentTab[];
}

export interface AgentTabs {
  list(): Promise<AgentTab[]>;
  /** Make the agent work in this tab (must be one of its own). Returns its page driver. */
  switchTo(tabId: number): Promise<PageDriver>;
  /** True once per task: the reminder to stay in one tab on one site. */
  remindSameSite(): boolean;
  /** Open a new tab in the agent's group (phase 4 tabs_create). */
  open(url: string, active: boolean): Promise<AgentTab>;
  /** Close a tab the agent opened (never the user's starting tab). Throws if it stays open. */
  close(tabId: number): Promise<void>;
  /** Close every tab WebHand opened, in any task. */
  closeAll(opts: { keepOriginal: boolean; includeUnrecorded: boolean }): Promise<ClosedTabs>;
  /** Wait until a tab has finished loading (capped). */
  waitForLoad(tabId: number): Promise<void>;
}

export interface Tool<A = ToolArgs> {
  /** snake_case, as the model calls it. */
  readonly name: string;
  /** Written for small models: what it does, when to use it, what it returns. */
  readonly description: string;
  /** Parameters schema, passed verbatim as `tools[].function.parameters`. */
  readonly schema: ObjectSchema;
  /**
   * `true`: always ask. `false`: never ask (site permission mode still applies).
   * Function: decide per call, e.g. `type` asks when the target is a password field.
   */
  readonly requiresApproval:
    | boolean
    | ((args: A, ctx: ToolContext) => Promise<ApprovalRequest | null> | ApprovalRequest | null);
  /**
   * Creation kind (see creationGuard): a repeated create/send/upload of the same kind in
   * one task is blocked unless args.reason explains why.
   */
  creation?(args: A, ctx: ToolContext): Promise<string | null>;
  /** Method syntax on purpose: lets typed tools live in one `Tool[]` registry. */
  execute(args: A, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * Define a tool whose argument type is inferred from its schema:
 *
 *   export default defineTool({
 *     name: 'navigate',
 *     schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
 *     ...
 *     async execute({ url }, ctx) { ... }   // url: string
 *   });
 */
export function defineTool<const S extends ObjectSchema>(
  tool: Omit<Tool<Infer<S>>, 'schema'> & { readonly schema: S },
): Tool {
  // Erase the arg type for the registry: the loop validates args against `schema`
  // at runtime before `execute` runs, which is what makes this narrowing sound.
  return tool as unknown as Tool;
}
