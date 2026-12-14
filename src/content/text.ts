import { SKIP_TAGS, collapse } from './roles';

const CHROME_TAGS = new Set(['NAV', 'FOOTER', 'ASIDE', 'HEADER', 'FORM', 'BUTTON', 'SELECT', 'TEXTAREA', 'INPUT', 'SVG', 'IFRAME']);
const CHROME_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search', 'menu', 'menubar', 'toolbar', 'dialog']);
const BLOCK = /^(P|DIV|SECTION|ARTICLE|MAIN|LI|UL|OL|DL|DT|DD|TABLE|TR|BLOCKQUOTE|PRE|FIGURE|FIGCAPTION|H[1-6]|HR|BR|TBODY|THEAD|DETAILS|SUMMARY)$/;

function hidden(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
  const s = el.ownerDocument.defaultView?.getComputedStyle(el);
  return s?.display === 'none' || s?.visibility === 'hidden';
}

/** Readability-lite: the element most likely to hold the main content. */
export function findMainContent(doc: Document): Element {
  const body = doc.body ?? doc.documentElement;
  const explicit = doc.querySelector('article, main, [role="main"]');
  if (explicit && collapse(explicit.textContent ?? '').length > 200) return explicit;

  const scores = new Map<Element, number>();
  for (const p of doc.querySelectorAll('p, pre, td, li, blockquote')) {
    const text = collapse(p.textContent ?? '');
    if (text.length < 25) continue;
    const score = 1 + text.split(',').length + Math.min(text.length / 100, 3);
    const parent = p.parentElement;
    if (parent) scores.set(parent, (scores.get(parent) ?? 0) + score);
    const grand = parent?.parentElement;
    if (grand) scores.set(grand, (scores.get(grand) ?? 0) + score / 2);
  }
  let best: Element | null = null;
  let bestScore = 0;
  for (const [el, raw] of scores) {
    const text = collapse(el.textContent ?? '').length || 1;
    const linkText = [...el.querySelectorAll('a')].reduce((n, a) => n + collapse(a.textContent ?? '').length, 0);
    const score = raw * (1 - linkText / text);
    if (score > bestScore) {
      best = el;
      bestScore = score;
    }
  }
  if (best && collapse(best.textContent ?? '').length > 200) return best;
  return body;
}

/** Main-content text with light Markdown structure (headings, lists, table rows). */
export function extractText(doc: Document, maxChars: number): { text: string; truncated: boolean } {
  const root = findMainContent(doc);
  const out: string[] = [];
  let inline = '';
  const flush = () => {
    const t = collapse(inline);
    if (t) out.push(t);
    inline = '';
  };

  const walk = (node: Node, isRoot = false): void => {
    if (node.nodeType === 3) {
      inline += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag) || hidden(el)) return;
    if (!isRoot && (CHROME_TAGS.has(tag) || CHROME_ROLES.has(el.getAttribute('role') ?? ''))) return;

    const heading = /^H([1-6])$/.exec(tag);
    if (heading) {
      flush();
      const t = collapse(el.textContent ?? '');
      if (t) out.push(`${'#'.repeat(Number(heading[1]))} ${t}`);
      return;
    }
    if (tag === 'PRE') {
      flush();
      out.push(el.textContent ?? '');
      return;
    }
    if (tag === 'TR') {
      flush();
      const cells = [...el.children].map((c) => collapse(c.textContent ?? '')).filter(Boolean);
      if (cells.length) out.push(cells.join(' | '));
      return;
    }
    if (tag === 'IMG') {
      const alt = collapse(el.getAttribute('alt') ?? '');
      if (alt) inline += ` [image: ${alt}] `;
      return;
    }
    const block = BLOCK.test(tag);
    if (block) flush();
    if (tag === 'LI') inline += '- ';
    const kids = el.shadowRoot ? el.shadowRoot.childNodes : el.childNodes;
    for (const k of kids) walk(k);
    if (block) flush();
  };
  walk(root, true);
  flush();

  let text = out.join('\n').replace(/\n{3,}/g, '\n\n');
  const truncated = text.length > maxChars;
  if (truncated) text = `${text.slice(0, maxChars)}…`;
  return { text, truncated };
}
