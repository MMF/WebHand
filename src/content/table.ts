import type { TableData } from '../shared/pageProtocol';
import { getRole } from './roles';

const TABLE_SEL = 'table, [role=table], [role=grid], [role=treegrid]';
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

function rowsOf(t: Element): { rows: string[][]; header: boolean } {
  if (t instanceof HTMLTableElement) {
    const rows: string[][] = [];
    for (const tr of Array.from(t.rows)) {
      const r: string[] = [];
      for (const c of Array.from(tr.cells)) {
        r.push(clean((c as HTMLElement).innerText || c.textContent || ''));
        for (let i = 1; i < c.colSpan; i++) r.push('');
      }
      if (r.some(Boolean)) rows.push(r);
    }
    const first = t.rows[0];
    const header = Boolean(t.tHead) || Boolean(first && Array.from(first.cells).every((c) => c.tagName === 'TH'));
    return { rows, header };
  }
  // ARIA table / grid: rows with cells, possibly virtualized or nested in rowgroups.
  const rowEls = Array.from(t.querySelectorAll('[role=row]')).filter((r) => r.closest(TABLE_SEL) === t);
  const rows = rowEls
    .map((r) => Array.from(r.querySelectorAll('[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]')).map((c) => clean((c as HTMLElement).innerText || c.textContent || '')))
    .filter((r) => r.some(Boolean));
  const header = Boolean(rowEls[0]?.querySelector('[role=columnheader]'));
  return { rows, header };
}

function nameOf(t: Element): string {
  const label = t.getAttribute('aria-label') ?? (t instanceof HTMLTableElement ? t.caption?.textContent : null);
  if (label) return clean(label);
  const id = t.getAttribute('aria-labelledby');
  if (id) return clean(id.split(/\s+/).map((x) => document.getElementById(x)?.textContent ?? '').join(' '));
  // The nearest heading before the table.
  let n: Element | null = t;
  for (let i = 0; n && i < 6; i++) {
    let p = n.previousElementSibling;
    while (p) {
      if (/^H[1-6]$/.test(p.tagName) || getRole(p) === 'heading') return clean(p.textContent ?? '');
      p = p.previousElementSibling;
    }
    n = n.parentElement;
  }
  return '';
}

export function extractTable(target: Element | null): TableData {
  const all = Array.from(document.querySelectorAll(TABLE_SEL)).filter((t) => !t.parentElement?.closest(TABLE_SEL)); // outermost only
  let t = target ? (target.matches(TABLE_SEL) ? target : target.closest(TABLE_SEL) ?? target.querySelector(TABLE_SEL)) : null;
  if (!t) {
    // The biggest table that has more than one row.
    let best = 0;
    for (const c of all) {
      const n = rowsOf(c).rows.length;
      if (n > best) {
        best = n;
        t = c;
      }
    }
  }
  if (!t) throw new Error('There is no table or grid on this page. Use extract_data for lists that are not tables.');
  const { rows, header } = rowsOf(t);
  return { name: nameOf(t), rows, header, others: Math.max(0, all.length - 1) };
}
