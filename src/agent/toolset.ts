/**
 * Which tool definitions to send. They sit at the very start of the prompt and are paid for
 * on every request, so only the core set is always there. Rare tools join when the request,
 * the page or the state of the task calls for them, or when the model asks (more_tools).
 *
 * Tools are never taken away during a task: each change makes the server read the whole
 * prompt again, so it should happen rarely.
 */
import { QA_TOOLS, toolSpecs } from '../tools/registry';
import moreTools from '../tools/moreTools';
import type { Tool } from '../tools/types';
import { CHARS_PER_TOKEN } from './contextBudget';

const CORE_ACT = ['read_page', 'get_text', 'find', 'screenshot', 'click', 'type', 'key_press', 'form_input', 'scroll', 'hover', 'navigate', 'reload', 'wait', 'ask_user', 'update_plan', 'done'];
const CORE_ASK = ['read_page', 'get_text', 'find', 'screenshot', 'extract_data', 'notes'];
const TABS = ['tabs_list', 'switch_tab', 'tabs_create', 'tabs_close', 'tabs_close_all_opened'];

/** Words in the user's request that point to a rare tool. */
const REQUEST: [RegExp, string[]][] = [
  [/\btabs?\b|\bcompar|\bside by side\b|\beach (site|page|link|result)|https?:\/\/\S+[^]*https?:\/\//i, [...TABS, 'notes']],
  [/\bupload|\battach/i, ['upload_file']],
  [/\bdrag|\breorder|\bre-?arrange|\bkanban|\bslider/i, ['drag']],
  [/\bzoom|\bcharts?\b|\bgraphs?\b|\bicons?\b|\btiny\b|\bsmall (text|print)/i, ['zoom', 'look']],
  [/\bimages?\b|\bpictures?\b|\bphotos?\b|\bcolou?rs?\b|\blooks? like\b|\blayout\b/i, ['look']],
  [/\bextract|\bscrape|\bjson\b|\bstructured/i, ['extract_data', 'extract_table']],
  [/\btables?\b|\bcsv\b|\bspreadsheet|\bexcel\b|\brows\b/i, ['extract_table']],
  [/\bdownload|\bexport|\bsave\b|\bcsv\b/i, ['download']],
  [/\bpdf\b/i, ['read_pdf']],
  [/\bconsole\b|\bdebug|\bbugs?\b|\bjavascript\b|\bnetwork\b|\brequests?\b|\bapi\b|\berrors?\b|\b[45]\d\d\b|\bbroken\b/i, ['read_console', 'read_network']],
  [/\bmobile\b|\btablet\b|\bresponsive|\bviewport|\bresize/i, ['resize_window']],
  [/\bhistory\b|\bvisited\b|\byesterday\b|\blast week\b/i, ['search_history']],
  [/\bbookmark/i, ['bookmarks']],
  [/\bcopy\b|\bclipboard\b/i, ['clipboard_write', 'select_text']],
  [/\bhighlight|\bselect the text/i, ['select_text']],
  [/\bgif\b|\brecord/i, ['record_gif']],
  [/\bnotes?\b/i, ['notes']],
];

/** Things in a page outline that need a rare tool. */
const PAGE: [RegExp, string[]][] = [
  [/^\s*\[\d+\] .*(type=file|\bno file\b|\bfiles=\d)/m, ['upload_file']],
  [/^\s*\[\d+\] .* draggable\b/m, ['drag']],
  [/^\s*\[\d+\] slider\b/m, ['drag']],
];

export interface ToolSignals {
  /** The user's own words. */
  request: string;
  /** Messages added since the last look: page outlines and tool results. */
  fresh: string;
  url?: string;
  /** Tabs the agent has. */
  tabs: number;
  dialogOpen: boolean;
  /** Older steps were trimmed: worth saving facts in notes. */
  trimmed: boolean;
}

/** Rare tools this moment calls for. */
export function neededTools(s: ToolSignals, all: readonly Tool[]): string[] {
  const need = new Set<string>();
  const add = (names: readonly string[]) => names.forEach((n) => need.add(n));
  for (const [re, names] of REQUEST) if (re.test(s.request)) add(names);
  for (const [re, names] of PAGE) if (re.test(s.fresh)) add(names);
  // Results name the tool to use next ("call switch_tab", "extract_table ref 12 reads them all").
  for (const t of all) if (t.name.includes('_') && new RegExp(`\\b${t.name}\\b`).test(s.fresh)) need.add(t.name);
  if (s.tabs > 1) add([...TABS, 'notes']);
  if (s.dialogOpen) need.add('handle_dialog');
  if (s.trimmed) need.add('notes');
  if (s.url && /\.pdf($|[?#])/i.test(s.url)) need.add('read_pdf');
  return [...need];
}

export class Toolset {
  private readonly active: Set<string>;
  /** The set a task starts with. Fixed, so a prompt that lists it doesn't change. */
  readonly core: readonly Tool[];

  /** `all`: every tool allowed in this mode, whether or not it has been sent. */
  constructor(readonly all: readonly Tool[]) {
    this.active = new Set(all === QA_TOOLS ? CORE_ASK : CORE_ACT);
    // Turned on by the user in settings: they want it used.
    this.active.add('run_js');
    this.core = all.filter((t) => this.active.has(t.name));
  }

  /** Add tools by name; returns the ones that exist in this mode. */
  load(names: readonly string[]): string[] {
    const known = names.filter((n) => this.all.some((t) => t.name === n));
    for (const n of known) this.active.add(n);
    return known;
  }

  /** The tools to define in the next request. */
  offered(): Tool[] {
    const on = this.all.filter((t) => this.active.has(t.name));
    // handle_dialog joins by itself when a dialog opens; before that there is nothing to handle.
    const off = this.all.filter((t) => !this.active.has(t.name) && t.name !== 'handle_dialog').map((t) => t.name);
    return off.length ? [...on, { ...moreTools, description: `Load more tools for your next steps, by name: ${off.join(', ')}.` } as Tool] : on;
  }
}

/** Estimated tokens the definitions take in each request. */
export function toolTokens(tools: readonly Tool[]): number {
  return Math.ceil(JSON.stringify(toolSpecs(tools)).length / CHARS_PER_TOKEN);
}
