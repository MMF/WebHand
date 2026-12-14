/** Messages between the service worker and the content script. */

export type SnapshotFilter = 'interactive' | 'all';

export interface SnapshotOptions {
  filter: SnapshotFilter;
  maxChars: number;
}

export interface PageSnapshot {
  url: string;
  title: string;
  /** Random per document load: refs from an older pageId are stale. */
  pageId: string;
  /** Formatted tree, `[12] button "Sign in"` lines. */
  text: string;
  /** Element lines emitted, and whether maxChars cut the tree short. */
  elements: number;
  truncated: boolean;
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

export type ContentRequest =
  | { type: 'page/snapshot'; options: SnapshotOptions }
  | { type: 'page/text'; maxChars: number }
  | { type: 'page/highlight'; refs: number[]; label?: string; durationMs?: number }
  | { type: 'page/clearHighlight' }
  /** Draw numbered boxes on every ref'd element in view (set-of-marks screenshot). */
  | { type: 'page/marks'; show: boolean }
  /** Scroll a ref into view and return its viewport rect (CSS px) for cropping. */
  | { type: 'page/rect'; ref: number }
  | { type: 'page/ping' };

export type ContentResponse<T = unknown> = { ok: true; value: T } | { ok: false; error: string };
