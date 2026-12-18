/**
 * A pragmatic subset of ARIA role and accessible-name computation, tuned for producing
 * short, useful lines for small models rather than full spec compliance.
 */

export const INTERACTIVE_ROLES = new Set([
  'link',
  'button',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'switch',
  'combobox',
  'listbox',
  'option',
  'slider',
  'spinbutton',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
  'clickable', // our own: a non-semantic element that behaves like a button
]);

/** Roles whose name may come from their text content. */
const NAME_FROM_CONTENT = new Set([
  'link',
  'button',
  'heading',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'treeitem',
  'cell',
  'gridcell',
  'columnheader',
  'rowheader',
  'checkbox',
  'radio',
  'switch',
  'tooltip',
  'clickable',
  'caption',
]);

/** Structural roles shown (even without a name) because they help orientation. */
export const LANDMARK_ROLES = new Set([
  'main',
  'navigation',
  'dialog',
  'alertdialog',
  'table',
  'grid',
  'treegrid',
  'tree',
  'list',
  'listbox',
  'tablist',
  'menu',
  'menubar',
  'toolbar',
  'form',
  'search',
  'banner',
  'contentinfo',
  'complementary',
  'region',
  'row',
  'alert',
  'status',
]);

const KNOWN_ROLES = new Set([
  ...INTERACTIVE_ROLES,
  ...NAME_FROM_CONTENT,
  ...LANDMARK_ROLES,
  'img',
  'figure',
  'group',
  'radiogroup',
  'rowgroup',
  'progressbar',
  'meter',
  'scrollbar',
  'separator',
  'article',
  'heading',
  'presentation',
  'none',
  'generic',
  'paragraph',
  'log',
  'marquee',
  'timer',
  'document',
  'application',
  'feed',
  'math',
  'note',
  'term',
  'definition',
]);

/** Elements we never descend into. */
export const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'HEAD',
  'META',
  'LINK',
  'BASE',
  'OBJECT',
  'EMBED',
  'CANVAS',
  'MAP',
  'DATALIST',
]);

/** Inline elements: their text merges into the surrounding line. */
export const INLINE_TAGS = new Set([
  'SPAN',
  'B',
  'I',
  'EM',
  'STRONG',
  'SMALL',
  'CODE',
  'ABBR',
  'MARK',
  'SUB',
  'SUP',
  'LABEL',
  'TIME',
  'U',
  'S',
  'Q',
  'CITE',
  'BR',
  'WBR',
  'FONT',
  'KBD',
  'VAR',
  'DFN',
  'BDI',
  'BDO',
  'DATA',
  'INS',
  'DEL',
  'A', // only reached for <a> without href (no role)
]);

const TEXTBOX_INPUTS = new Set(['text', 'email', 'tel', 'url', 'password', 'date', 'datetime-local', 'month', 'week', 'time', 'color', '']);

export function getRole(el: Element): string | null {
  const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0]?.toLowerCase();
  if (explicit && KNOWN_ROLES.has(explicit)) {
    return explicit === 'presentation' || explicit === 'none' || explicit === 'generic' ? null : explicit;
  }
  const tag = el.tagName;
  switch (tag) {
    case 'A':
    case 'AREA':
      return el.hasAttribute('href') ? 'link' : null;
    case 'BUTTON':
    case 'SUMMARY':
      return 'button';
    case 'INPUT': {
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      if (type === 'hidden') return null;
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'search') return 'searchbox';
      if (['button', 'submit', 'reset', 'image', 'file'].includes(type)) return 'button';
      if (TEXTBOX_INPUTS.has(type)) return 'textbox';
      return 'textbox';
    }
    case 'TEXTAREA':
      return 'textbox';
    case 'SELECT': {
      const s = el as HTMLSelectElement;
      return s.multiple || s.size > 1 ? 'listbox' : 'combobox';
    }
    case 'IMG':
      return (el.getAttribute('alt') ?? '').trim() ? 'img' : null;
    case 'H1':
    case 'H2':
    case 'H3':
    case 'H4':
    case 'H5':
    case 'H6':
      return 'heading';
    case 'NAV':
      return 'navigation';
    case 'MAIN':
      return 'main';
    case 'DIALOG':
      return el.hasAttribute('open') ? 'dialog' : null;
    case 'TABLE':
      return 'table';
    case 'TR':
      return 'row';
    case 'TD':
      return 'cell';
    case 'TH':
      return 'columnheader';
    case 'FORM':
      return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || el.hasAttribute('name') ? 'form' : null;
    case 'IFRAME':
    case 'FRAME':
      return 'iframe';
    case 'VIDEO':
      return 'video';
    case 'AUDIO':
      return 'audio';
    case 'PROGRESS':
      return 'progressbar';
    case 'METER':
      return 'meter';
  }
  if (isContentEditable(el)) return 'textbox';
  return null;
}

function isContentEditable(el: Element): boolean {
  const v = el.getAttribute('contenteditable');
  // Only the editing host, not its descendants.
  return (v === '' || v === 'true' || v === 'plaintext-only') && !el.parentElement?.closest('[contenteditable=""],[contenteditable="true"]');
}

export const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

function rootOf(el: Element): Document | ShadowRoot {
  const root = el.getRootNode();
  return root instanceof ShadowRoot || (root as Document).nodeType === 9 ? (root as Document | ShadowRoot) : el.ownerDocument;
}

function byId(el: Element, id: string): Element | null {
  const root = rootOf(el);
  return 'getElementById' in root ? root.getElementById(id) : null;
}

function isHiddenForName(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
  if (SKIP_TAGS.has(el.tagName)) return true;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return style?.display === 'none' || style?.visibility === 'hidden';
}

/**
 * Visible text of a subtree, as a name: uses aria-label / alt of children where present.
 * `self` is the control whose name we're computing: its own value never counts (that's
 * how a wrapping <label> would otherwise leak a password into the name). `skip` leaves out
 * parts that get a line of their own.
 */
export function textOf(node: Node, depth = 0, self?: Element, skip?: (el: Element) => boolean): string {
  if (depth > 30) return '';
  if (node.nodeType === 3) return node.textContent ?? '';
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  if (isHiddenForName(el) || (depth > 0 && skip?.(el))) return '';
  const label = el.getAttribute('aria-label');
  if (label && depth > 0) return ` ${label} `;
  if (el.tagName === 'IMG') return ` ${el.getAttribute('alt') ?? ''} `;
  if (el === self) return '';
  if (el.tagName === 'INPUT') {
    const input = el as HTMLInputElement;
    // Embedded controls contribute their value, except secrets and on/off inputs.
    if (['password', 'hidden', 'checkbox', 'radio', 'file'].includes(input.type)) return ' ';
    return ` ${input.value} `;
  }
  if (el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return ' ';
  if (el.tagName === 'svg' || el.tagName === 'SVG') {
    const title = el.querySelector('title')?.textContent;
    return title ? ` ${title} ` : '';
  }
  let kids: Iterable<Node> = el.shadowRoot ? el.shadowRoot.childNodes : el.childNodes;
  if (el.tagName === 'SLOT') {
    const assigned = (el as HTMLSlotElement).assignedNodes({ flatten: true });
    if (assigned.length) kids = assigned;
  }
  let out = '';
  for (const k of kids) out += textOf(k, depth + 1, self, skip);
  return INLINE_TAGS.has(el.tagName) ? out : ` ${out} `;
}

function labelsFor(el: Element): string {
  const id = el.getAttribute('id');
  const parts: string[] = [];
  if (id) {
    const root = rootOf(el);
    const all = root.querySelectorAll(`label[for="${id.replace(/["\\]/g, "\\$&")}"]`);
    for (const l of all) parts.push(textOf(l, 0, el));
  }
  const wrapping = el.closest('label');
  if (wrapping && !parts.length) parts.push(textOf(wrapping, 0, el));
  return collapse(parts.join(' '));
}

export function accessibleName(el: Element, role: string | null): string {
  const labelledby = el.getAttribute('aria-labelledby');
  if (labelledby) {
    const text = collapse(
      labelledby
        .split(/\s+/)
        .map((id) => {
          const ref = byId(el, id);
          return ref ? (ref.getAttribute('aria-label') ?? textOf(ref)) : '';
        })
        .join(' '),
    );
    if (text) return text;
  }
  const aria = collapse(el.getAttribute('aria-label') ?? '');
  if (aria) return aria;

  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (['button', 'submit', 'reset'].includes(type)) {
      return collapse((el as HTMLInputElement).value) || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
    }
    if (type === 'image') return collapse(el.getAttribute('alt') ?? '') || 'Submit';
    const label = labelsFor(el);
    if (label) return label;
    return collapse(el.getAttribute('title') ?? el.getAttribute('placeholder') ?? el.getAttribute('aria-placeholder') ?? '');
  }
  if (tag === 'IMG') return collapse(el.getAttribute('alt') ?? '');
  if (tag === 'IFRAME' || tag === 'FRAME') return collapse(el.getAttribute('title') ?? el.getAttribute('name') ?? '');
  if (tag === 'TABLE') {
    const caption = (el as HTMLTableElement).caption;
    if (caption) return collapse(textOf(caption));
  }
  if (tag === 'FIELDSET') {
    const legend = el.querySelector(':scope > legend');
    if (legend) return collapse(textOf(legend));
  }
  if (role && NAME_FROM_CONTENT.has(role)) {
    // A tree item contains its whole branch: only its own label is its name.
    const text = collapse(textOf(el, 0, undefined, role === 'treeitem' ? isBranch : undefined));
    if (text) return text;
  }
  const title = collapse(el.getAttribute('title') ?? '');
  if (title) return title;
  // Icon-only controls; for elements without a role, callers pass null or the tag name.
  return !role || ICON_NAMED.has(role) || !KNOWN_ROLES.has(role) ? iconName(el) : '';
}

/** The part of a tree item that holds its children. */
export const isBranch = (el: Element): boolean => /^(group|treeitem|tree)$/.test(el.getAttribute('role') ?? '');

const ICON_NAMED = new Set(['button', 'link', 'tab', 'menuitem', 'clickable']);
const ICON_CLASS = /^(?:fa|bi|mdi|ri|pi|la|icon|el-icon|glyphicon|anticon|codicon|octicon|lucide|feather)-([a-z][a-z0-9-]*)$/;
/** Classes that match ICON_CLASS but only set the icon's size, style or place. */
const ICON_STYLE = /^(xs|sm|lg|xl|fw|ul|li|border|inverse|spin|pulse|solid|regular|light|thin|brands|duotone|rotate-.*|flip-.*|stack.*|pull-.*|wrapper|container|btn|button|box|only|large|small|medium|white|black)$/;

/** What an icon font's class says about a control with no text: "fa fa-search" → "search icon". */
export function iconName(el: Element): string {
  if (collapse(textOf(el))) return '';
  const names = new Set<string>();
  for (const node of [el, ...el.querySelectorAll('i,span,svg')]) {
    for (const cls of node.classList) {
      const name = ICON_CLASS.exec(cls)?.[1];
      if (name && !ICON_STYLE.test(name)) names.add(name.replace(/-/g, ' '));
    }
  }
  // Several icons: a container, not one control.
  return names.size === 1 ? `${[...names][0]} icon` : '';
}

/** zTree marks folders only by a class on the toggle before the label ("switch center_close"). */
function treeToggleState(el: Element): string | null {
  const toggle = el.tagName === 'A' ? el.previousElementSibling : null;
  if (!toggle?.classList.contains('switch')) return null;
  const state = /(?:^|\s)\w+_(open|close)(?:\s|$)/.exec(toggle.className)?.[1];
  return state ? (state === 'open' ? 'expanded' : 'collapsed') : null;
}

/** Short state annotations: value="…", checked, disabled, expanded, level=2 … */
export function stateOf(el: Element, role: string): string[] {
  const out: string[] = [];
  const attr = (n: string) => el.getAttribute(n);
  const tag = el.tagName;

  if (role === 'heading') {
    const level = attr('aria-level') ?? (/^H[1-6]$/.test(tag) ? tag.slice(1) : null);
    if (level) out.push(`level=${level}`);
  }
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    const input = el as HTMLInputElement;
    const type = input.type?.toLowerCase() ?? '';
    if (role === 'checkbox' || role === 'radio') {
      out.push(input.indeterminate ? 'mixed' : input.checked ? 'checked' : 'unchecked');
    } else if (type === 'file') {
      out.push(input.files?.length ? `files=${input.files.length}` : 'no file');
    } else if (!['button', 'submit', 'reset', 'image'].includes(type)) {
      // Never reveal what's in a password field.
      out.push(type === 'password' ? `value="${input.value ? '••••' : ''}"` : `value=${JSON.stringify(truncate(input.value ?? '', 80))}`);
      if (type && type !== 'text' && type !== 'textarea' && role === 'textbox') out.push(`type=${type}`);
    }
    if (input.required) out.push('required');
    if (input.readOnly) out.push('readonly');
  } else if (tag === 'SELECT') {
    const s = el as HTMLSelectElement;
    const selected = [...s.selectedOptions].map((o) => collapse(o.text));
    out.push(`value=${JSON.stringify(truncate(selected.join(', '), 80))}`);
    const options = [...s.options].map((o) => truncate(collapse(o.text), 40));
    out.push(`options=[${options.slice(0, 12).join(' | ')}${options.length > 12 ? ` | …+${options.length - 12}` : ''}]`);
  } else if (role === 'textbox' && el.getAttribute('contenteditable') !== null) {
    out.push(`value=${JSON.stringify(truncate(collapse(el.textContent ?? ''), 80))}`);
  } else if (role === 'slider' || role === 'spinbutton' || role === 'progressbar' || role === 'meter') {
    const v = attr('aria-valuetext') ?? attr('aria-valuenow') ?? (el as HTMLInputElement).value;
    if (v) out.push(`value=${JSON.stringify(v)}`);
  }

  const checked = attr('aria-checked');
  if (checked && (role === 'checkbox' || role === 'radio' || role === 'switch' || role.startsWith('menuitem')) && !(tag === 'INPUT')) {
    out.push(checked === 'true' ? 'checked' : checked === 'mixed' ? 'mixed' : 'unchecked');
  }
  if ((el as HTMLButtonElement).disabled === true || attr('aria-disabled') === 'true') out.push('disabled');
  const expanded = attr('aria-expanded');
  if (expanded) out.push(expanded === 'true' ? 'expanded' : 'collapsed');
  const toggle = expanded ? null : treeToggleState(el);
  if (toggle) out.push(toggle);
  if (tag === 'DETAILS' || (tag === 'SUMMARY' && el.parentElement?.tagName === 'DETAILS')) {
    out.push(el.parentElement?.hasAttribute('open') || el.hasAttribute('open') ? 'expanded' : 'collapsed');
  }
  if (attr('aria-selected') === 'true') out.push('selected');
  const pressed = attr('aria-pressed');
  if (pressed === 'true') out.push('pressed');
  if (attr('aria-invalid') === 'true') out.push('invalid');
  const current = attr('aria-current');
  if (current && current !== 'false') out.push('current');
  if (attr('aria-required') === 'true' && !out.includes('required')) out.push('required');
  if (el.ownerDocument.activeElement === el) out.push('focused');
  return out;
}
