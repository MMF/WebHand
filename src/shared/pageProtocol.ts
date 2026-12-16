/** Messages between the service worker and the content script. */

export type SnapshotFilter = 'interactive' | 'all';

export interface SnapshotOptions {
  filter: SnapshotFilter;
  maxChars: number;
  /** For the model: collapse long tables and off-screen sections (content/compact.ts). */
  compact?: boolean;
  /** Set by sendToTab: number new refs above this (unique across a tab's documents). */
  refBase?: number;
}

export const PAGE_NEEDS = ['upload_file', 'drag', 'extract_table'] as const;
export type PageNeed = (typeof PAGE_NEEDS)[number];

export interface PageSnapshot {
  url: string;
  title: string;
  /** Random per document load: refs from an older pageId are stale. */
  pageId: string;
  /** Formatted tree, `[12] button "Sign in"` lines. */
  text: string;
  /** compact: the outline before collapsing, for comparing the page before and after an action. */
  full?: string;
  /** Element lines emitted, and whether maxChars cut the tree short. */
  elements: number;
  truncated: boolean;
  /** Rare tools that elements on the page call for, judged by the elements and never by text. */
  needs?: PageNeed[];
  /** Highest ref issued in this document so far. */
  maxRef?: number;
  viewport: { width: number; height: number; scrollY: number; scrollHeight: number };
}

export interface PageText {
  url: string;
  title: string;
  text: string;
  truncated: boolean;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
  /** Set when something else would receive a click at this point (e.g. a cookie banner). */
  covered?: string;
}

/** What the approval and permission logic needs to know about an action's target. */
export interface ElementInfo {
  ref: number;
  role: string;
  name: string;
  tag: string;
  inputType?: string;
  isPassword: boolean;
  /** Accepts typed text (text inputs, textareas, contenteditable, textbox roles). */
  typeable: boolean;
  editable: boolean;
  inForm: boolean;
  formName?: string;
  isSubmit: boolean;
  dialogName?: string;
  rowName?: string;
  href?: string;
  download: boolean;
  disabled: boolean;
  pageHasPaymentFields: boolean;
  url: string;
  title: string;
}

/** Cheap page fingerprint for verifying that an action changed something. */
export interface ScrollPos {
  x: number;
  y: number;
  /** Viewport size in CSS px. */
  width: number;
  height: number;
  dpr: number;
}

export interface HitTestResult {
  x: number;
  y: number;
  desc: string;
  ref: number | null;
  info: ElementInfo | null;
}

export interface PageState {
  url: string;
  title: string;
  focused: string;
  pageId: string;
  /** Scroll positions of the window and main scroll containers ("0,340"). */
  scroll: string;
}

export type ContentRequest =
  | { type: 'page/snapshot'; options: SnapshotOptions }
  | { type: 'page/text'; maxChars: number }
  | { type: 'page/highlight'; refs: number[]; label?: string; durationMs?: number }
  | { type: 'page/clearHighlight' }
  /** Draw numbered boxes on every ref'd element in view (set-of-marks screenshot). */
  | { type: 'page/marks'; show: boolean }
  /** Scroll a ref into view and return its viewport rect (CSS px) for cropping. */
  | { type: 'page/rect'; ref: number }
  | { type: 'page/ping' }
  | { type: 'page/state' }
  /** Resolve a ref (re-binding / scroll-searching if needed), scroll it into view, return a click point. */
  | { type: 'page/point'; ref: number }
  | { type: 'page/info'; ref: number }
  | { type: 'page/focusedInfo' }
  | { type: 'page/glow'; on: boolean }
  /** Window scroll, viewport size (CSS px) and devicePixelRatio. */
  | { type: 'page/scrollPos' }
  /** What is at a point (viewport, or page coordinates with page=true). */
  | { type: 'page/hitTest'; x: number; y: number; page: boolean }
  /** Page-coordinate box → viewport box (scrolls the window if needed). */
  | { type: 'page/toViewport'; rect: Rect }
  /** Editable fields nearest to a ref. */
  | { type: 'page/nearbyEditables'; ref: number }
  /** A table/grid's cells (extract_table): by ref, or the biggest table on the page. */
  | { type: 'page/table'; ref?: number }
  /** Workflow recording on/off in this document. */
  | { type: 'page/record'; on: boolean }
  /** Select an element's text (or the first match of `text` inside it); returns what was selected. */
  | { type: 'page/selectText'; ref: number; text?: string }
  /** Agent cursor: move (animated), click ripple, typing highlight, hide. */
  | { type: 'page/cursor'; visible?: boolean; op: 'move' | 'click' | 'type' | 'hide'; x?: number; y?: number; ref?: number; durationMs?: number }
  | { type: 'page/setFiles'; ref: number; files: { name: string; type: string; data: string }[] }
  | { type: 'page/focus'; ref: number; clear: boolean }
  | { type: 'page/value'; ref: number }
  | { type: 'page/formInput'; ref: number; value: string }
  | { type: 'page/syntheticClick'; ref: number; double: boolean; button: 'left' | 'right' | 'middle' }
  | { type: 'page/syntheticType'; ref: number; text: string }
  | { type: 'page/syntheticKey'; key: string }
  | { type: 'page/scrollIntoView'; ref: number }
  | { type: 'page/scrollFallback'; dx: number; dy: number }
  | { type: 'page/wheelPoint' }
  | { type: 'page/find'; query: string; scroll: boolean }
  | { type: 'page/settle'; quietMs: number; timeoutMs: number }
  | { type: 'page/waitFor'; text?: string; selector?: string; timeoutMs: number };

export type ContentResponse<T = unknown> = { ok: true; value: T } | { ok: false; error: string };

export interface TableData {
  /** Caption, aria-label or nearby heading. */
  name: string;
  rows: string[][];
  /** First row is a header row. */
  header: boolean;
  /** Other tables on the page (for the model to pick by ref). */
  others: number;
}
