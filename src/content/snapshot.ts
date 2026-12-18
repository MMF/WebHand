import type { PageNeed, SnapshotOptions } from '../shared/pageProtocol';
import { compactOutline, render, type OutlineLine } from './compact';
import { fingerprintOf, type RefRegistry } from './refs';
import {
  INLINE_TAGS,
  INTERACTIVE_ROLES,
  LANDMARK_ROLES,
  SKIP_TAGS,
  accessibleName,
  collapse,
  getRole,
  iconName,
  isBranch,
  stateOf,
  textOf,
  truncate,
} from './roles';

/** Layout access, injectable so the walker runs under jsdom (which has no layout). */
export interface Geometry {
  /** Rect relative to the element's own document viewport, or null if unknown. */
  rect(el: Element): { x: number; y: number; width: number; height: number } | null;
  viewport: { width: number; height: number };
  /** Whether the element shows a pointer cursor (used to spot clickable divs). */
  cursorPointer?(el: Element): boolean;
  /** Extensions can read closed shadow roots (chrome.dom.openOrClosedShadowRoot). */
  shadowRoot?(el: Element): ShadowRoot | null;
}

/** Called for every element line emitted (used by find and ref re-binding). */
export type Visitor = (hit: { el: Element; ref: number; role: string; name: string; line: string }) => void;

export interface TreeResult {
  text: string;
  elements: number;
  truncated: boolean;
  /** compact: the outline before collapsing. */
  full?: string;
  needs: PageNeed[];
}

/** How much of a page is walked before collapsing. */
const COMPACT_SOURCE_CHARS = 60_000;

const MAX_NAME = 100;
const MAX_TEXT_LINE = 300;
const INTERACTIVE_SELECTOR =
  'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[role=menuitem],[role=tab],[contenteditable=""],[contenteditable=true]';

/** Roles shown in "all" mode even without a name. */
const ALWAYS_SHOWN = new Set(['heading', 'img', 'cell', 'gridcell', 'columnheader', 'rowheader', 'video', 'audio', 'progressbar', 'meter', 'caption']);

/** Roles whose children we skip because the line already says everything. */
const LEAF_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'slider', 'spinbutton', 'img', 'progressbar', 'meter', 'video', 'audio']);

class Writer {
  readonly lines: OutlineLine[] = [];
  readonly needs = new Set<PageNeed>();
  private chars = 0;
  elements = 0;
  truncated = false;
  private text = '';
  private textDepth = 0;
  private textOff = false;

  constructor(private readonly max: number) {}

  get full(): boolean {
    return this.truncated;
  }

  line(depth: number, text: string, role: string, off: boolean): void {
    this.flushText();
    this.push({ depth, text, role, off });
  }

  addText(depth: number, s: string, off: () => boolean): void {
    if (!collapse(this.text)) {
      this.textDepth = depth;
      this.textOff = true;
    }
    this.text += s;
    // Off-screen only if every piece of it is.
    if (this.textOff && collapse(s)) this.textOff = off();
  }

  flushText(): void {
    const t = collapse(this.text);
    this.text = '';
    if (t.length >= 2 || /\w/.test(t)) this.push({ depth: this.textDepth, text: truncate(t, MAX_TEXT_LINE), off: this.textOff });
  }

  private push(line: OutlineLine): void {
    if (this.truncated) return;
    const { length } = render(line);
    if (this.chars + length + 1 > this.max) {
      this.truncated = true;
      return;
    }
    this.lines.push(line);
    this.chars += length + 1;
  }
}

interface Ctx {
  filter: SnapshotOptions['filter'];
  refs: RefRegistry;
  geo: Geometry;
  w: Writer;
  origin: string;
  /** Offset of the current (i)frame document within the top viewport. */
  offset: { x: number; y: number };
  visitor?: Visitor;
}

interface Scope {
  depth: number;
  /** Plain text is collected (false inside rows: the row line already has it). */
  text: boolean;
  /** Inside an emitted interactive element: don't emit nested "clickable" divs. */
  inInteractive: boolean;
  /** Inside a row: plain cells are folded into the row line. */
  inRow: boolean;
}

export function snapshotTree(doc: Document, options: SnapshotOptions, refs: RefRegistry, geo: Geometry, visitor?: Visitor): TreeResult {
  const w = new Writer(options.compact ? COMPACT_SOURCE_CHARS : options.maxChars);
  const ctx: Ctx = { filter: options.filter, refs, geo, w, origin: safeOrigin(doc), offset: { x: 0, y: 0 }, visitor };
  const root = doc.body ?? doc.documentElement;
  refs.beginPass();
  if (root) walkChildren(root, ctx, { depth: 0, text: options.filter === 'all', inInteractive: false, inRow: false });
  w.flushText();
  refs.prune();
  const full = w.lines.map(render).join('\n');
  if (!options.compact) return { text: full, elements: w.elements, truncated: w.truncated, needs: [...w.needs] };
  const { text, truncated, hiddenRows } = compactOutline(w.lines, options.maxChars);
  if (hiddenRows) w.needs.add('extract_table');
  return { text, elements: w.elements, truncated: truncated || w.truncated, full, needs: [...w.needs] };
}

function safeOrigin(doc: Document): string {
  try {
    return new URL(doc.URL).origin;
  } catch {
    return '';
  }
}

function childrenOf(node: Element, geo: Geometry): Iterable<Node> {
  const shadow = node.shadowRoot ?? geo.shadowRoot?.(node) ?? null;
  if (shadow) return shadow.childNodes;
  if (node.tagName === 'SLOT') {
    const assigned = (node as HTMLSlotElement).assignedNodes({ flatten: true });
    return assigned.length ? assigned : node.childNodes;
  }
  return node.childNodes;
}

function walkChildren(parent: Element, ctx: Ctx, scope: Scope): void {
  for (const child of childrenOf(parent, ctx.geo)) {
    if (ctx.w.full) return;
    visit(child, ctx, scope);
  }
}

function isHidden(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
  if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'hidden') return true;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  if (!style) return false;
  return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden';
}

function visit(node: Node, ctx: Ctx, scope: Scope): void {
  if (node.nodeType === 3) {
    if (scope.text) ctx.w.addText(scope.depth, node.textContent ?? '', () => node.parentElement !== null && isOffscreen(node.parentElement, ctx));
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (SKIP_TAGS.has(tag) || isHidden(el) || isCollapsedInput(el, ctx)) return;

  if (tag === 'SVG') {
    // Icons: only meaningful when labelled.
    const label = el.getAttribute('aria-label') ?? el.querySelector('title')?.textContent;
    if (label && ctx.filter === 'all' && !scope.inInteractive) emit(el, 'img', collapse(label), [], ctx, scope);
    return;
  }

  // A closed <details> renders only its summary (Chrome hides the rest via
  // content-visibility, which inner elements' computed styles don't reveal).
  if (tag === 'DETAILS' && !el.hasAttribute('open')) {
    const summary = [...el.children].find((c) => c.tagName === 'SUMMARY');
    if (summary) visit(summary, ctx, scope);
    return;
  }
  // A label tied to a control: the control's line already carries the label text.
  if (tag === 'LABEL' && (el as HTMLLabelElement).control) {
    walkChildren(el, ctx, { ...scope, text: false });
    return;
  }

  let role = getRole(el);
  if (!role && !scope.inInteractive && isClickable(el, ctx)) role = 'clickable';
  const block = !INLINE_TAGS.has(tag);
  if (block) ctx.w.flushText();

  if (role === 'iframe') {
    visitFrame(el as HTMLIFrameElement, ctx, scope);
    return;
  }

  const interactive = role !== null && INTERACTIVE_ROLES.has(role);
  const isCell = role === 'cell' || role === 'gridcell' || role === 'columnheader' || role === 'rowheader';

  // A cell holding a button or link: show the control, not the cell.
  if (isCell && el.querySelector(INTERACTIVE_SELECTOR)) {
    walkChildren(el, ctx, scope);
    if (block) ctx.w.flushText();
    return;
  }
  // Plain cells inside a row are already summarized on the row line.
  if (isCell && scope.inRow) return;

  if (role === 'row') {
    const name = accessibleName(el, role) || rowSummary(el);
    if (ctx.filter === 'all' && name) {
      const depth = emit(el, 'row', name, stateOf(el, 'row'), ctx, scope);
      walkChildren(el, ctx, { ...scope, depth, text: false, inRow: true });
    } else {
      walkChildren(el, ctx, { ...scope, text: false, inRow: true });
    }
    return;
  }

  // Drag sources (kanban cards, sortable items) need a ref even without an interactive role.
  if (!interactive && !scope.inInteractive && el.getAttribute('draggable') === 'true') {
    const r = role ?? 'clickable';
    const name = accessibleName(el, r) || accessibleName(el, 'clickable');
    const depth = emit(el, r, name, [...stateOf(el, r), 'draggable'], ctx, scope);
    walkChildren(el, ctx, { ...scope, depth, text: false, inInteractive: true });
    if (block) ctx.w.flushText();
    return;
  }

  const show =
    role !== null &&
    (interactive ||
      (ctx.filter === 'all' && (ALWAYS_SHOWN.has(role) || LANDMARK_ROLES.has(role) || accessibleName(el, role) !== '')));

  if (!show || role === null) {
    walkChildren(el, ctx, scope);
    if (block) ctx.w.flushText();
    return;
  }

  const nested = role === 'clickable' ? nestedClickables(el, ctx) : [];
  const name = nested.length ? ownText(el, nested) : accessibleName(el, role);
  // Empty headings/cells add noise.
  if (!interactive && !LANDMARK_ROLES.has(role) && !name) {
    walkChildren(el, ctx, scope);
    return;
  }
  const depth = emit(el, role, name, stateOf(el, role), ctx, scope, el as HTMLAnchorElement);

  if (LEAF_ROLES.has(role)) return;
  // Items inside an item (tree nodes, a card with its own actions) are separate targets.
  if (nested.length || (role === 'treeitem' && [...el.querySelectorAll('[role]')].some(isBranch))) {
    walkChildren(el, ctx, { ...scope, depth, text: false, inInteractive: false });
    if (block) ctx.w.flushText();
    return;
  }
  const hasNestedControls = interactive || role === 'heading' ? el.querySelector(INTERACTIVE_SELECTOR) !== null : true;
  if (!hasNestedControls) return; // name already carries the text
  walkChildren(el, ctx, {
    ...scope,
    depth,
    // Text inside a named control is already in its name.
    text: scope.text && !interactive && role !== 'heading',
    inInteractive: scope.inInteractive || interactive,
  });
  if (block) ctx.w.flushText();
}

/** Emit one element line; returns the depth for its children. */
function emit(el: Element, role: string, name: string, states: string[], ctx: Ctx, scope: Scope, link?: HTMLAnchorElement): number {
  // Named elements get a fingerprint so re-rendered copies keep the same ref.
  const ref = ctx.refs.refFor(el, name ? fingerprintOf(role, name) : undefined);
  let line = `[${ref}] ${role}`;
  if (name) line += ` ${JSON.stringify(truncate(name, MAX_NAME))}`;
  if (states.length) line += ` ${states.join(' ')}`;
  if (role === 'link' && link) {
    const href = shortHref(link, ctx.origin);
    if (href) line += ` → ${href}`;
  }
  if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'file') ctx.w.needs.add('upload_file');
  if (role === 'slider' || el.getAttribute('draggable') === 'true') ctx.w.needs.add('drag');
  const off = isOffscreen(el, ctx);
  if (off) line += ' (offscreen)';
  ctx.visitor?.({ el, ref, role, name, line });
  ctx.w.line(scope.depth, line, role, off);
  ctx.w.elements++;
  return scope.depth + 1;
}

function visitFrame(frame: HTMLIFrameElement, ctx: Ctx, scope: Scope): void {
  let doc: Document | null = null;
  try {
    doc = frame.contentDocument;
  } catch {
    doc = null;
  }
  const name = accessibleName(frame, 'iframe');
  if (!doc?.body) {
    emit(frame, 'iframe', name, ['(cross-origin, not readable)'], ctx, scope);
    return;
  }
  const depth = emit(frame, 'iframe', name, [], ctx, scope);
  const r = ctx.geo.rect(frame);
  const saved = ctx.offset;
  const savedOrigin = ctx.origin;
  ctx.offset = { x: saved.x + (r?.x ?? 0), y: saved.y + (r?.y ?? 0) };
  ctx.origin = safeOrigin(doc);
  walkChildren(doc.body, ctx, { ...scope, depth });
  ctx.w.flushText();
  ctx.offset = saved;
  ctx.origin = savedOrigin;
}

function rowSummary(row: Element): string {
  const cells = [...row.children].filter((c) => /^(TD|TH)$/.test(c.tagName) || /cell|header/.test(c.getAttribute('role') ?? ''));
  const parts = (cells.length ? cells : [row]).map((c) => collapse(textOf(c))).filter(Boolean);
  return parts.join(' | ');
}

/** Looks clickable on its own: a click handler, focusable or a pointer cursor, around a short label or an icon. */
function actsClickable(el: Element, ctx: Ctx): boolean {
  if (INLINE_TAGS.has(el.tagName) && !/^(SPAN|A|I)$/.test(el.tagName)) return false;
  const tabindex = el.getAttribute('tabindex');
  const pointer = ctx.geo.cursorPointer?.(el) === true && !(el.parentElement && ctx.geo.cursorPointer?.(el.parentElement));
  if (!(el.hasAttribute('onclick') || (tabindex !== null && Number(tabindex) >= 0) || pointer)) return false;
  // Large containers with a pointer cursor are wrappers, not buttons.
  const text = collapse(textOf(el));
  return text.length <= 150 && (text.length > 0 || iconName(el) !== '') && !el.querySelector(INTERACTIVE_SELECTOR);
}

/** Visible clickable elements inside another one (zTree: every <li tabindex=0> holds its whole branch). */
function nestedClickables(el: Element, ctx: Ctx): Element[] {
  const shown = (c: Element) => {
    for (let n: Element | null = c; n && n !== el; n = n.parentElement) if (isHidden(n)) return false;
    return true;
  };
  return [...el.querySelectorAll('[tabindex],[onclick],a,i')].filter((c) => !getRole(c) && actsClickable(c, ctx) && shown(c));
}

const ownText = (el: Element, nested: Element[]): string => collapse(textOf(el, 0, undefined, (c) => nested.includes(c)));

function isClickable(el: Element, ctx: Ctx): boolean {
  if (!actsClickable(el, ctx)) return false;
  // Nothing of its own besides the items inside it: they are the targets.
  const nested = nestedClickables(el, ctx);
  return !nested.length || ownText(el, nested) !== '';
}

/**
 * A search box folded away behind its icon (no width, fully transparent). Typing into it does
 * nothing until the icon opens it. Textareas are left alone: web terminals type through one.
 */
function isCollapsedInput(el: Element, ctx: Ctx): boolean {
  if (el.tagName !== 'INPUT' || !/^(textbox|searchbox)$/.test(getRole(el) ?? '') || el.ownerDocument.activeElement === el) return false;
  const r = ctx.geo.rect(el);
  return r !== null && r.width < 10 && el.ownerDocument.defaultView?.getComputedStyle(el).opacity === '0';
}

function isOffscreen(el: Element, ctx: Ctx): boolean {
  const r = ctx.geo.rect(el);
  if (!r) return false;
  const x = r.x + ctx.offset.x;
  const y = r.y + ctx.offset.y;
  const { width: vw, height: vh } = ctx.geo.viewport;
  return y + r.height <= 0 || y >= vh || x + r.width <= 0 || x >= vw;
}

export function shortHref(a: HTMLAnchorElement, origin: string): string {
  const raw = a.getAttribute('href') ?? '';
  if (!raw || raw.startsWith('javascript:')) return '';
  try {
    const u = new URL(a.href);
    const s = u.origin === origin ? `${u.pathname}${u.search}${u.hash}` : `${u.host}${u.pathname === '/' ? '' : u.pathname}${u.search}`;
    return truncate(s, 80);
  } catch {
    return truncate(raw, 80);
  }
}
