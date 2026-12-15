import { describe, expect, it } from 'vitest';
import { neededTools, Toolset, toolTokens, type ToolSignals } from '../../src/agent/toolset';
import { OPT_IN_TOOLS, QA_TOOLS, TOOLS } from '../../src/tools/registry';

const ACT = TOOLS.filter((t) => !OPT_IN_TOOLS.has(t.name));
const need = (o: Partial<ToolSignals>) => neededTools({ request: '', fresh: '', tabs: 1, dialogOpen: false, trimmed: false, ...o }, ACT);
const names = (t: Toolset) => t.offered().map((x) => x.name);

describe('tool definitions', () => {
  it('the Act-mode tool set stays under 3,000 tokens, and half of what it was (5,900)', () => {
    expect(toolTokens(new Toolset(ACT).offered())).toBeLessThan(2000);
    // With tabs, notes and a dialog in play.
    const busy = new Toolset(ACT);
    busy.load(need({ tabs: 2, dialogOpen: true, trimmed: true }));
    expect(toolTokens(busy.offered())).toBeLessThan(3000);
  });
  it('every description is one sentence', () => {
    for (const t of TOOLS) expect(t.description.replace(/\.$/, ''), t.name).not.toMatch(/[.!?]\s/);
  });
  it('Ask mode sends read tools only', () => {
    const t = new Toolset(QA_TOOLS);
    t.load(need({ tabs: 2, request: 'upload and download in new tabs' }));
    for (const n of names(t)) expect(['more_tools', ...QA_TOOLS.map((x) => x.name)]).toContain(n);
    expect(t.offered().at(-1)?.description).not.toMatch(/\bclick\b|tabs_/);
  });
});

describe('rare tools join when needed', () => {
  it('a plain task gets none of them, and can load them by name', () => {
    expect(need({ request: 'Click the Invoices link and create an invoice' })).toEqual([]);
    const t = new Toolset(ACT);
    expect(names(t)).not.toContain('resize_window');
    expect(t.offered().at(-1)?.description).toContain('resize_window');
    expect(t.offered().at(-1)?.description).not.toContain('run_js');
    expect(t.load(['resize_window', 'nope', 'run_js'])).toEqual(['resize_window']);
    expect(names(t)).toContain('resize_window');
    expect(t.offered().at(-1)?.description).not.toContain('resize_window');
  });
  it('state: a second tab, an open dialog, trimmed context, a PDF', () => {
    expect(need({ tabs: 2 })).toEqual(expect.arrayContaining(['tabs_list', 'switch_tab', 'tabs_create', 'tabs_close', 'tabs_close_all_opened', 'notes']));
    expect(need({ dialogOpen: true })).toEqual(['handle_dialog']);
    expect(need({ trimmed: true })).toEqual(['notes']);
    expect(need({ url: 'https://x.test/report.pdf?v=1' })).toEqual(['read_pdf']);
  });
  it('the page: file inputs, draggable items, and results that name a tool', () => {
    expect(need({ fresh: '[4] button "Attachment" no file' })).toEqual(['upload_file']);
    expect(need({ fresh: '  [9] listitem "Task A" draggable' })).toEqual(['drag']);
    expect(need({ fresh: '… 40 more rows (extract_table ref 3 reads them all; find searches them)' })).toEqual(['extract_table']);
    expect(need({ fresh: 'Download our app, zoom in, take notes, look around' })).toEqual([]); // ordinary words on a page
  });
  it('the request', () => {
    expect(need({ request: 'Close the tabs you opened' })).toContain('tabs_close_all_opened');
    expect(need({ request: 'Save this table as CSV' })).toEqual(expect.arrayContaining(['extract_table', 'download']));
    expect(need({ request: 'Why is the console full of errors?' })).toEqual(['read_console', 'read_network']);
    expect(need({ request: 'Open https://a.test and https://b.test' })).toContain('tabs_create');
  });
});
