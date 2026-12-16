/**
 * Makes a page outline cheaper for the model without hiding what matters now: everything
 * in view stays; long tables keep their first rows and the ones in view; on big pages each
 * off-screen section becomes one line that still names its fields and buttons with refs.
 */
export interface OutlineLine {
  depth: number;
  text: string;
  /** Element role; undefined for plain text. */
  role?: string;
  /** Entirely outside the viewport. */
  off: boolean;
  /** Stands for this many lines (a "… N more rows" line). */
  count?: number;
}

/** Tables up to this many rows are never collapsed. */
const TABLE_ROWS = 12;
const FIRST_ROWS = 5;
const MAX_ROWS = 25;
/** Outlines shorter than this (~2K tokens) keep their off-screen sections. */
const FOLD_OVER_CHARS = 6000;
const MIN_FOLD = 4;
/** A heading starts a new section once the current one has this many lines. */
const SECTION_LINES = 8;
const NAMED_CONTROLS = 8;

const SECTION = new Set(['heading', 'region', 'navigation', 'main', 'banner', 'contentinfo', 'complementary', 'form', 'search', 'article', 'table', 'grid', 'list']);
const FIELDS = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'spinbutton', 'slider']);
const refOf = (text: string) => /^\[(\d+)\]/.exec(text)?.[1];

export const render = (l: Pick<OutlineLine, 'depth' | 'text'>): string => `${'  '.repeat(Math.min(l.depth, 12))}${l.text}`;

/** Keep the first rows of each long table, and the rows in view. */
export function collapseTables(lines: OutlineLine[]): OutlineLine[] {
  const out: OutlineLine[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] as OutlineLine;
    if (line.role !== 'row') {
      out.push(line);
      i++;
      continue;
    }
    // Rows at this depth, each with the controls nested in it.
    const rows: OutlineLine[][] = [];
    for (; i < lines.length; i++) {
      const l = lines[i] as OutlineLine;
      if (l.depth < line.depth || (l.depth === line.depth && l.role !== 'row')) break;
      if (l.depth === line.depth) rows.push([l]);
      else rows.at(-1)?.push(l);
    }
    if (rows.length <= TABLE_ROWS) {
      out.push(...rows.flat());
      continue;
    }
    const table = out.findLast((l) => l.depth < line.depth && /^(table|grid|treegrid)$/.test(l.role ?? ''));
    const ref = table && refOf(table.text);
    let shown = 0;
    let hidden: OutlineLine[] = [];
    const flush = () => {
      if (!hidden.length) return;
      out.push({ depth: line.depth, text: `… ${hidden.length} more row${hidden.length > 1 ? 's' : ''} (extract_table${ref ? ` ref ${ref}` : ''} reads them all; find searches them)`, role: 'row', off: hidden.every((r) => r.off), count: hidden.length });
      hidden = [];
    };
    rows.forEach((row, n) => {
      const head = row[0] as OutlineLine;
      if (shown < MAX_ROWS && (n < FIRST_ROWS || !head.off)) {
        flush();
        out.push(...row);
        shown++;
      } else hidden.push(head);
    });
    flush();
  }
  return out;
}

function summarize(section: OutlineLine[]): OutlineLine {
  const head = section[0] as OutlineLine;
  const counts = new Map<string, number>();
  for (const l of section.slice(1)) {
    const role = l.role ?? 'text line';
    counts.set(role, (counts.get(role) ?? 0) + (l.count ?? 1));
  }
  const short = (s: string) => s.replace(/ \(offscreen\)$/, '');
  const what = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([role, n]) => `${n} ${role}${n > 1 ? (/(s|x|ch)$/.test(role) ? 'es' : 's') : ''}`);
  // Fields first: they are what a form task looks for.
  const body = section.slice(1);
  const controls = [...body.filter((l) => FIELDS.has(l.role ?? '')), ...body.filter((l) => l.role === 'button')].map((l) => short(l.text).slice(0, 60));
  const named = controls.length ? `, including ${controls.slice(0, NAMED_CONTROLS).join('; ')}${controls.length > NAMED_CONTROLS ? `; +${controls.length - NAMED_CONTROLS} more` : ''}` : '';
  return { ...head, text: `${short(head.text).slice(0, 120)} (offscreen section: ${what.join(', ')}${named})` };
}

/** Turn each run of off-screen lines into one line per section. */
export function foldOffscreen(lines: OutlineLine[]): OutlineLine[] {
  const out: OutlineLine[] = [];
  for (let i = 0; i < lines.length; ) {
    if (!(lines[i] as OutlineLine).off) {
      out.push(lines[i++] as OutlineLine);
      continue;
    }
    const sections: OutlineLine[][] = [[]];
    for (; i < lines.length && (lines[i] as OutlineLine).off; i++) {
      const l = lines[i] as OutlineLine;
      const cur = sections.at(-1) as OutlineLine[];
      if (SECTION.has(l.role ?? '') && cur.length >= SECTION_LINES) sections.push([l]);
      else cur.push(l);
    }
    for (const s of sections) {
      if (s.length < MIN_FOLD) out.push(...s);
      else out.push(summarize(s));
    }
  }
  return out;
}

/** The outline to send, cut at maxChars. */
export function compactOutline(lines: OutlineLine[], maxChars: number): { text: string; truncated: boolean; hiddenRows: boolean } {
  let kept = collapseTables(lines);
  const hiddenRows = kept.some((l) => l.role === 'row' && l.count !== undefined);
  if (kept.reduce((n, l) => n + l.text.length + 1, 0) > FOLD_OVER_CHARS) kept = foldOffscreen(kept);
  const out: string[] = [];
  let chars = 0;
  for (const l of kept) {
    const line = render(l);
    if (chars + line.length + 1 > maxChars) return { text: out.join('\n'), truncated: true, hiddenRows };
    out.push(line);
    chars += line.length + 1;
  }
  return { text: out.join('\n'), truncated: false, hiddenRows };
}
