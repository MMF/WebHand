import type { ElementInfo, Point } from '../shared/pageProtocol';
import type { RefRegistry } from './refs';
import { accessibleName, collapse, getRole, isBranch, textOf, truncate } from './roles';
import { snapshotTree, type Geometry } from './snapshot';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const OVERLAY_TAG = 'WEBHAND-OVERLAY';

// ───────────────────────── settle ─────────────────────────

/** Resolve once the DOM has had no mutations for `quietMs` (ignoring our own overlay). */
export function domQuiet(quietMs: number, timeoutMs: number): Promise<{ settled: boolean; waitedMs: number }> {
  const start = performance.now();
  return new Promise((resolve) => {
    let timer = setTimeout(done, quietMs, true);
    const hard = setTimeout(done, timeoutMs, false);
    const obs = new MutationObserver((records) => {
      if (records.every((r) => isOurs(r.target))) return;
      clearTimeout(timer);
      timer = setTimeout(done, quietMs, true);
    });
    obs.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    function done(settled: boolean) {
      clearTimeout(timer);
      clearTimeout(hard);
      obs.disconnect();
      resolve({ settled, waitedMs: Math.round(performance.now() - start) });
    }
  });
}

function isOurs(node: Node): boolean {
  for (let n: Node | null = node; n; n = n.parentNode ?? (n instanceof ShadowRoot ? n.host : null)) {
    if (n.nodeType === 1 && (n as Element).tagName === OVERLAY_TAG) return true;
  }
  return false;
}

// ───────────────────────── resolving refs ─────────────────────────

/** Full pass that lets re-rendered elements re-adopt their refs. */
function rebindPass(refs: RefRegistry, geo: Geometry): void {
  snapshotTree(document, { filter: 'all', maxChars: 10_000_000 }, refs, geo);
}

interface Scrollable {
  el: Element;
  area: number;
}

/** Scroll containers that matter, largest visible first (virtualized lists live in these). */
export function scrollables(): Element[] {
  const out: Scrollable[] = [];
  for (const el of document.querySelectorAll('*')) {
    if (el.scrollHeight <= el.clientHeight + 20 || el.clientHeight < 80) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') continue;
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    if (w * h > 0) out.push({ el, area: w * h });
  }
  out.sort((a, b) => b.area - a.area);
  const list = out.slice(0, 3).map((s) => s.el);
  const root = document.scrollingElement;
  if (root && root.scrollHeight > root.clientHeight + 20) list.push(root);
  return list;
}

/**
 * Scroll each candidate container from the top, a screen at a time, until `found()`
 * returns true. Virtualized lists only render rows near the viewport, so this is how
 * "Security" gets into the DOM at all. Restores the position if nothing is found.
 */
export async function scrollSearch(found: () => boolean, maxSteps = 60): Promise<boolean> {
  for (const c of scrollables()) {
    const start = c.scrollTop;
    c.scrollTop = 0;
    await domQuiet(120, 800);
    if (found()) return true;
    for (let i = 0; i < maxSteps; i++) {
      const before = c.scrollTop;
      c.scrollTop = before + Math.max(100, c.clientHeight * 0.8);
      await domQuiet(120, 800);
      if (found()) return true;
      if (c.scrollTop === before) break; // reached the end
    }
    c.scrollTop = start;
  }
  return false;
}

export async function resolveRef(ref: number, refs: RefRegistry, geo: Geometry): Promise<Element> {
  let el = refs.get(ref);
  if (el) return el;
  // Never issued in this document (e.g. a ref from before a navigation): never guess.
  if (!refs.issued(ref)) throw new Error(`Element [${ref}] no longer exists on the page (it is from an earlier page). Use refs from the newest page outline, or call read_page or find.`);
  rebindPass(refs, geo);
  el = refs.get(ref);
  if (el) return el;
  const fp = refs.fingerprint(ref);
  if (fp && (await scrollSearch(() => (rebindPass(refs, geo), refs.get(ref) !== null)))) {
    el = refs.get(ref);
    if (el) return el;
  }
  const what = fp ? ` (${fp.replace('|', ' "')}")` : '';
  throw new Error(`Element [${ref}]${what} no longer exists on the page. Call read_page or find for fresh refs.`);
}

// ───────────────────────── geometry & hit testing ─────────────────────────

/** Element rect in top-level viewport CSS px, accounting for same-origin iframes. */
function topRect(el: Element): DOMRect {
  const r = el.getBoundingClientRect();
  let x = r.x;
  let y = r.y;
  let win = el.ownerDocument.defaultView;
  while (win && win !== window && win.frameElement) {
    const fr = win.frameElement.getBoundingClientRect();
    x += fr.x + (win.frameElement as HTMLElement).clientLeft;
    y += fr.y + (win.frameElement as HTMLElement).clientTop;
    win = win.frameElement.ownerDocument.defaultView;
  }
  return new DOMRect(x, y, r.width, r.height);
}

function deepElementFromPoint(x: number, y: number): Element | null {
  let doc: Document | ShadowRoot = document;
  let hit = document.elementFromPoint(x, y);
  let ox = 0;
  let oy = 0;
  for (let i = 0; hit && i < 20; i++) {
    if (hit.shadowRoot) {
      const inner: Element | null = hit.shadowRoot.elementFromPoint(x - ox, y - oy);
      if (inner && inner !== hit) {
        doc = hit.shadowRoot;
        hit = inner;
        continue;
      }
    }
    if (hit.tagName === 'IFRAME') {
      try {
        const fdoc = (hit as HTMLIFrameElement).contentDocument;
        if (fdoc) {
          const fr = hit.getBoundingClientRect();
          ox += fr.x;
          oy += fr.y;
          const inner = fdoc.elementFromPoint(x - ox, y - oy);
          if (inner) {
            doc = fdoc;
            hit = inner;
            continue;
          }
        }
      } catch {
        /* cross-origin */
      }
    }
    break;
  }
  void doc;
  return hit;
}

function within(hit: Element, target: Element): boolean {
  for (let n: Node | null = hit; n; n = n.parentNode ?? (n instanceof ShadowRoot ? n.host : null)) {
    if (n === target) return true;
  }
  return hit instanceof HTMLLabelElement && hit.control === target;
}

function describe(el: Element): string {
  const role = getRole(el) ?? el.tagName.toLowerCase();
  const name = truncate(accessibleName(el, role) || collapse(textOf(el)), 60);
  const dialog = el.closest('[role=dialog],[role=alertdialog],dialog');
  const where = dialog ? ` inside dialog "${truncate(accessibleName(dialog, 'dialog') || collapse(textOf(dialog)), 40)}"` : '';
  return `${role}${name ? ` "${name}"` : ''}${where}`;
}

/** Where the element itself is: for an expanded tree item, its label row and not its branch. */
function ownRect(el: Element): DOMRect {
  const r = topRect(el);
  if (getRole(el) !== 'treeitem') return r;
  const branch = [...el.querySelectorAll('[role]')].filter(isBranch).map(topRect).find((b) => b.height > 0 && b.top > r.top);
  return branch ? new DOMRect(r.x, r.y, r.width, branch.top - r.top) : r;
}

/** Scroll the element into view and find a point where a click would actually land on it. */
export function clickPoint(el: Element): Point {
  const r0 = ownRect(el);
  const inView = r0.top >= 0 && r0.left >= 0 && r0.bottom <= innerHeight && r0.right <= innerWidth;
  if (!inView) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = ownRect(el);
  if (r.width === 0 && r.height === 0) return { x: r.x, y: r.y, covered: 'element has no size (hidden?)' };
  const points = [
    [0.5, 0.5],
    [0.25, 0.5],
    [0.75, 0.5],
    [0.5, 0.25],
    [0.5, 0.75],
  ] as const;
  let blocker: Element | null = null;
  for (const [fx, fy] of points) {
    const x = r.x + r.width * fx;
    const y = r.y + r.height * fy;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    const hit = deepElementFromPoint(x, y);
    if (hit && within(hit, el)) return { x: Math.round(x), y: Math.round(y) };
    blocker ??= hit;
  }
  const c = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  return { ...c, covered: blocker ? describe(blocker) : 'outside the visible area' };
}

/** A point over the main scroll container, so a wheel event scrolls what the user sees. */
export function wheelPoint(): Point {
  const c = scrollables()[0];
  if (c && c !== document.scrollingElement) {
    const r = c.getBoundingClientRect();
    return { x: Math.round(Math.max(0, r.left) + Math.min(r.width, innerWidth) / 2), y: Math.round(Math.max(0, r.top) + Math.min(r.height, innerHeight - Math.max(0, r.top)) / 2) };
  }
  return { x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) };
}

// ───────────────────────── element info (for approvals) ─────────────────────────

const PAYMENT_FIELD = /card.?num|cc-?num|cc-number|cvc|cvv|security.?code|expir|iban/i;

export function elementInfo(el: Element, ref: number): ElementInfo {
  const role = getRole(el) ?? (el.getAttribute('contenteditable') !== null ? 'textbox' : el.tagName.toLowerCase());
  const input = el as HTMLInputElement;
  const form = el.closest('form');
  const dialog = el.closest('[role=dialog],[role=alertdialog],dialog');
  const row = el.closest('[role=row],tr');
  const fields = [...document.querySelectorAll('input')].some((i) =>
    PAYMENT_FIELD.test(`${i.name} ${i.id} ${i.autocomplete} ${i.getAttribute('aria-label') ?? ''} ${i.placeholder}`),
  );
  const link = el.closest('a[href]') as HTMLAnchorElement | null;
  return {
    ref,
    role,
    name: truncate(accessibleName(el, role) || collapse(textOf(el)), 120),
    tag: el.tagName.toLowerCase(),
    inputType: el.tagName === 'INPUT' ? input.type : undefined,
    isPassword: el.tagName === 'INPUT' && input.type === 'password',
    editable: /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (el as HTMLElement).isContentEditable,
    typeable:
      (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/.test(input.type)) ||
      el.tagName === 'TEXTAREA' ||
      (el as HTMLElement).isContentEditable ||
      /^(textbox|searchbox|combobox)$/.test(getRole(el) ?? ''),
    inForm: Boolean(form),
    formName: form ? truncate(accessibleName(form, 'form') || form.getAttribute('name') || '', 60) : undefined,
    isSubmit: (el.tagName === 'BUTTON' && ((el as HTMLButtonElement).type || 'submit') === 'submit' && Boolean(form)) || (el.tagName === 'INPUT' && /^(submit|image)$/.test(input.type)),
    dialogName: dialog ? truncate(accessibleName(dialog, 'dialog') || collapse(textOf(dialog)), 80) : undefined,
    rowName: row ? truncate(collapse(textOf(row)), 120) : undefined,
    href: link?.href,
    download: Boolean(link?.hasAttribute('download')),
    disabled: (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true',
    pageHasPaymentFields: fields,
    url: location.href,
    title: document.title,
  };
}

// ───────────────────────── focus, values, forms ─────────────────────────

const valueSetter = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) =>
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')?.set;

function fire(el: Element, ...types: string[]) {
  for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true, composed: true }));
}

/** Focus the element; with `clear`, select its content so typed text replaces it. */
export function focusAndSelect(el: Element, clear: boolean): boolean {
  (el as HTMLElement).focus({ preventScroll: false });
  if (clear) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      try {
        el.select();
      } catch {
        /* some types (e.g. number) don't support selection */
      }
      if (el.value && el.selectionStart === el.selectionEnd) {
        valueSetter(el)?.call(el, '');
        fire(el, 'input');
      }
    } else if ((el as HTMLElement).isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  }
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active === el || (active !== null && within(active, el));
}

export function valueOf(el: Element): string {
  if (el instanceof HTMLInputElement) return el.type === 'password' ? (el.value ? '••••' : '') : el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value;
  if (el instanceof HTMLTextAreaElement) return el.value;
  if (el instanceof HTMLSelectElement) return [...el.selectedOptions].map((o) => collapse(o.text)).join(', ');
  return collapse(el.textContent ?? '');
}

const TRUTHY = /^(true|on|yes|checked|1|check|select(ed)?)$/i;

/** Set selects, checkboxes, radios, dates and other inputs in a framework-friendly way. */
export function formInput(el: Element, value: string): string {
  if (el instanceof HTMLSelectElement) {
    const wanted = value.split(el.multiple ? /\s*,\s*/ : /$^/).map((v) => v.trim().toLowerCase());
    const opts = [...el.options];
    const pick = (v: string) =>
      opts.find((o) => collapse(o.text).toLowerCase() === v) ?? opts.find((o) => o.value.toLowerCase() === v) ?? opts.find((o) => collapse(o.text).toLowerCase().includes(v));
    const chosen = wanted.map(pick);
    if (chosen.some((o) => !o)) throw new Error(`No option matching "${value}". Options: ${opts.map((o) => collapse(o.text)).join(' | ')}`);
    for (const o of opts) o.selected = chosen.includes(o);
    fire(el, 'input', 'change');
    return `selected ${chosen.map((o) => `"${collapse(o?.text ?? '')}"`).join(', ')}`;
  }
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    const want = TRUTHY.test(value.trim());
    if (el.checked !== want) el.click();
    return `${el.type} is now ${el.checked ? 'checked' : 'unchecked'}`;
  }
  const role = el.getAttribute('role');
  if (role === 'checkbox' || role === 'switch' || role === 'radio' || role === 'menuitemcheckbox') {
    const want = TRUTHY.test(value.trim());
    if ((el.getAttribute('aria-checked') === 'true') !== want) (el as HTMLElement).click();
    return `${role} is now ${el.getAttribute('aria-checked') === 'true' ? 'checked' : 'unchecked'}`;
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el instanceof HTMLInputElement && el.type === 'password') throw new Error('Password fields are filled by the user, never by WebHand.');
    (el as HTMLElement).focus();
    valueSetter(el)?.call(el, value);
    fire(el, 'input', 'change');
    return `value is now "${truncate(el.value, 80)}"`;
  }
  throw new Error(`form_input can't set a ${el.tagName.toLowerCase()}${role ? ` (role ${role})` : ''}. Use click or type instead.`);
}

// ───────────────────────── fallbacks without the debugger ─────────────────────────

export function syntheticClick(el: Element, p: Point, double: boolean, button: 'left' | 'right' | 'middle'): void {
  const b = button === 'left' ? 0 : button === 'middle' ? 1 : 2;
  const opts = { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, button: b, view: window };
  el.dispatchEvent(new PointerEvent('pointerdown', opts));
  el.dispatchEvent(new MouseEvent('mousedown', opts));
  (el as HTMLElement).focus?.();
  el.dispatchEvent(new PointerEvent('pointerup', opts));
  el.dispatchEvent(new MouseEvent('mouseup', opts));
  if (button === 'right') el.dispatchEvent(new MouseEvent('contextmenu', opts));
  else el.dispatchEvent(new MouseEvent('click', { ...opts, detail: 1 }));
  if (double) el.dispatchEvent(new MouseEvent('dblclick', { ...opts, detail: 2 }));
}

export function syntheticType(el: Element, text: string): void {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    valueSetter(el)?.call(el, el.value.slice(0, start) + text + el.value.slice(end));
    fire(el, 'input', 'change');
  } else {
    document.execCommand('insertText', false, text);
  }
}

export function syntheticKey(key: string): void {
  let target: Element | null = document.activeElement ?? document.body;
  while (target?.shadowRoot?.activeElement) target = target.shadowRoot.activeElement;
  const t = target ?? document.body;
  const init = { key, bubbles: true, cancelable: true, composed: true };
  t.dispatchEvent(new KeyboardEvent('keydown', init));
  t.dispatchEvent(new KeyboardEvent('keyup', init));
  if (key === 'Enter' && t instanceof HTMLInputElement && t.form) t.form.requestSubmit();
}

export function scrollFallback(dx: number, dy: number): string {
  const c = scrollables()[0] ?? document.scrollingElement;
  if (!c) return 'nothing to scroll';
  const before = c.scrollTop;
  c.scrollBy({ left: dx, top: dy, behavior: 'instant' });
  return c.scrollTop === before ? 'already at the end' : 'scrolled';
}

// ───────────────────────── find & wait ─────────────────────────

interface Hit {
  ref: number;
  line: string;
  score: number;
}

function scoreName(name: string, line: string, q: string, tokens: string[]): number {
  const n = name.toLowerCase();
  if (!n && !line) return 0;
  if (n === q) return 100;
  if (n.startsWith(q)) return 90 - Math.min(20, n.length - q.length);
  if (n.includes(q)) return 80 - Math.min(30, n.length - q.length);
  const hits = tokens.filter((t) => n.includes(t)).length;
  if (hits === tokens.length && tokens.length > 1) return 60;
  if (line.toLowerCase().includes(q)) return 40;
  if (tokens.length > 1 && hits >= Math.ceil(tokens.length / 2)) return 20 + hits;
  return 0;
}

export async function find(query: string, refs: RefRegistry, geo: Geometry, allowScroll: boolean): Promise<{ matches: string[]; scrolled: boolean }> {
  const q = collapse(query).toLowerCase().replace(/^["']|["']$/g, '');
  const tokens = q.split(/\s+/).filter((t) => t.length > 1);
  const search = (): Hit[] => {
    const hits: Hit[] = [];
    snapshotTree(document, { filter: 'all', maxChars: 10_000_000 }, refs, geo, ({ ref, name, line }) => {
      const score = scoreName(name, line, q, tokens);
      if (score > 0) hits.push({ ref, line: line.trim(), score });
    });
    return hits.sort((a, b) => b.score - a.score).slice(0, 10);
  };
  let hits = search();
  let scrolled = false;
  if ((!hits.length || (hits[0]?.score ?? 0) < 60) && allowScroll) {
    scrolled = await scrollSearch(() => {
      hits = search();
      return (hits[0]?.score ?? 0) >= 60;
    });
    if (!scrolled) hits = search();
  }
  return { matches: hits.map((h) => h.line), scrolled };
}

export async function waitFor(o: { text?: string; selector?: string; timeoutMs: number }): Promise<boolean> {
  const end = performance.now() + o.timeoutMs;
  const needle = o.text?.toLowerCase();
  for (;;) {
    if (needle && (document.body?.innerText ?? '').toLowerCase().includes(needle)) return true;
    if (o.selector) {
      try {
        if (document.querySelector(o.selector)) return true;
      } catch {
        throw new Error(`Invalid CSS selector: ${o.selector}`);
      }
    }
    if (performance.now() > end) return false;
    await sleep(200);
  }
}

// ───────────────────────── file upload ─────────────────────────

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The file input for a target: itself, one inside it, or the one its label/button controls. */
function fileInputFor(el: Element): HTMLInputElement | null {
  const isFile = (e: Element | null | undefined): e is HTMLInputElement => e instanceof HTMLInputElement && e.type === 'file';
  if (isFile(el)) return el;
  const inner = el.querySelector('input[type=file]');
  if (isFile(inner)) return inner;
  if (el instanceof HTMLLabelElement && isFile(el.control)) return el.control;
  const forId = el.getAttribute('for') ?? el.getAttribute('aria-controls');
  if (forId) {
    const byId = el.ownerDocument.getElementById(forId);
    if (isFile(byId)) return byId;
  }
  // A styled "Upload" button usually sits next to a hidden input in the same container.
  for (let p = el.parentElement, i = 0; p && i < 3; p = p.parentElement, i++) {
    const near = p.querySelectorAll('input[type=file]');
    if (near.length === 1 && isFile(near[0])) return near[0];
  }
  return null;
}

/** Put files on a file input (change event) or drop them on a drop zone. */
export function setFiles(el: Element, files: { name: string; type: string; data: string }[]): string {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(new File([b64ToBytes(f.data)], f.name, { type: f.type || 'application/octet-stream' }));
  const names = files.map((f) => `"${f.name}"`).join(', ');
  const input = fileInputFor(el);
  if (input) {
    if (input.disabled) throw new Error('That file input is disabled.');
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return `Attached ${names} to the file input.`;
  }
  const r = el.getBoundingClientRect();
  const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true, composed: true, dataTransfer: dt };
  for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, at));
  return `Dropped ${names} on the element (no file input found, so a drop was simulated).`;
}

// ───────────────────────── coordinates ─────────────────────────

export interface HitResult {
  /** Viewport CSS px to click. */
  x: number;
  y: number;
  /** What is at that point, e.g. menuitem "Word document". */
  desc: string;
  /** The element (or its interactive ancestor) at the point, for approvals. */
  el: Element | null;
}

/** The nearest interactive ancestor of a hit (a span inside a button → the button). */
export function interactiveAncestor(hit: Element): Element {
  for (let n: Element | null = hit, i = 0; n && i < 8; n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null), i++) {
    const role = getRole(n);
    if (role && /^(button|link|menuitem\w*|option|tab|checkbox|radio|switch|textbox|searchbox|combobox|treeitem|row|gridcell|listitem)$/.test(role)) return n;
    if (n instanceof HTMLElement && (n.isContentEditable || n.onclick || n.getAttribute('tabindex') === '0')) return n;
  }
  return hit;
}

/**
 * What is at a point. `page`: the point is in page coordinates (from a screenshot mapping):
 * scroll it into view first if needed, then convert to viewport coordinates.
 */
export function hitTest(x: number, y: number, page: boolean): HitResult {
  let vx = x;
  let vy = y;
  if (page) {
    vx = x - scrollX;
    vy = y - scrollY;
    if (vx < 0 || vy < 0 || vx >= innerWidth || vy >= innerHeight) {
      scrollTo({ left: Math.max(0, x - innerWidth / 2), top: Math.max(0, y - innerHeight / 2), behavior: 'instant' });
      vx = x - scrollX;
      vy = y - scrollY;
    }
  }
  vx = Math.round(vx);
  vy = Math.round(vy);
  if (vx < 0 || vy < 0 || vx >= innerWidth || vy >= innerHeight) return { x: vx, y: vy, desc: 'nothing (outside the visible page)', el: null };
  const hit = deepElementFromPoint(vx, vy);
  if (!hit) return { x: vx, y: vy, desc: 'nothing', el: null };
  const el = interactiveAncestor(hit);
  return { x: vx, y: vy, desc: describe(el), el };
}

/** Page-coordinate box → viewport box, scrolling the window to show it if needed. */
export function toViewport(r: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
  let vx = r.x - scrollX;
  let vy = r.y - scrollY;
  if (vx < 0 || vy < 0 || vx + r.width > innerWidth || vy + r.height > innerHeight) {
    scrollTo({ left: Math.max(0, r.x - 20), top: Math.max(0, r.y - 20), behavior: 'instant' });
    vx = r.x - scrollX;
    vy = r.y - scrollY;
  }
  return { x: vx, y: vy, width: r.width, height: r.height };
}

const EDITABLE_SELECTOR =
  'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=image]):not([type=range]):not([type=color]),textarea,[contenteditable=""],[contenteditable=true],[role=textbox],[role=searchbox],[role=combobox]';

/** Editable fields closest to an element, as outline lines with refs (for type errors). */
export function nearbyEditables(target: Element, refFor: (el: Element, role: string, name: string) => number, max = 5): string[] {
  const t = target.getBoundingClientRect();
  const cx = t.x + t.width / 2;
  const cy = t.y + t.height / 2;
  const out: { d: number; line: string }[] = [];
  const seen = new Set<Element>();
  const visit = (root: Document | ShadowRoot) => {
    for (const el of root.querySelectorAll(EDITABLE_SELECTOR)) {
      if (seen.has(el) || (el as HTMLInputElement).disabled) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const role = getRole(el) ?? 'textbox';
      const name = truncate(accessibleName(el, role), 60);
      const d = Math.hypot(r.x + r.width / 2 - cx, r.y + r.height / 2 - cy);
      out.push({ d, line: `[${refFor(el, role, name)}] ${role}${name ? ` "${name}"` : ''}` });
    }
    for (const host of root.querySelectorAll('*')) if (host.shadowRoot) visit(host.shadowRoot);
  };
  visit(document);
  return out
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((o) => o.line);
}
