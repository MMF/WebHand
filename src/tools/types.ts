import type { Infer, ObjectSchema } from '../shared/schema';
import type { LPError } from '../shared/errors';
import type { PageSnapshot, PageText, SnapshotOptions } from '../shared/pageProtocol';
import type { Settings } from '../shared/settings';

/** Arguments as they arrive from the model, after runtime validation against `schema`. */
export type ToolArgs = Record<string, unknown>;

/** Why an action needs the user's explicit go-ahead. */
export type ApprovalReason =
  | 'site-permission' // site is in "Ask before acting" mode
  | 'payment' // submit on a payment / checkout page
  | 'purchase'
  | 'send-message' // sending a message or email
  | 'delete'
  | 'download'
  | 'run-js'
  | 'password'; // never auto-filled: the user types it themselves

export interface ApprovalRequest {
  reason: ApprovalReason;
  /** Plain-language description of what will happen, shown in the approval card. */
  summary: string;
  /** Element ref to highlight on the page while the user decides. */
  targetRef?: number;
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
      /** Structured payload for the UI (e.g. extract_table rows). Not sent to the model. */
      data?: unknown;
    }
  | { ok: false; error: LPError };

export interface ScreenshotOptions {
  fullPage?: boolean;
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
  readonly tab: chrome.tabs.Tab & { id: number };
  snapshot(options: SnapshotOptions): Promise<PageSnapshot>;
  text(maxChars: number): Promise<PageText>;
  highlight(refs: number[], label?: string): Promise<void>;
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
  /** The model can see images (screenshots go to it, not just to the UI). */
  vision: boolean;
  // input: InputDriver;        (phase 3) CDP trusted input with content-script fallback
  // tabs: AgentTabs;           (phase 4) the agent's tab group; rejects foreign tab ids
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
