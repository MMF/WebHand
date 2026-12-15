import { describe, expect, it } from 'vitest';
import { parseCombo } from '../../src/background/keys';
import { fallbackInstructions, parseToolCalls, repairJson } from '../../src/agent/fallbackParser';
import { LoopDetector } from '../../src/agent/loopDetector';
import { classifyClick, classifyKey, classifyType } from '../../src/agent/risk';
import { describeChange, diffOutline } from '../../src/agent/verify';
import { modeFor, siteKey } from '../../src/shared/permissions';
import type { ElementInfo, PageState } from '../../src/shared/pageProtocol';

const TOOLS = ['click', 'type', 'navigate', 'read_page'];

describe('fallback JSON parser', () => {
  it('parses the canonical fenced block and hides it from the visible text', () => {
    const r = parseToolCalls('I will open it.\n```json\n{"tool": "click", "args": {"ref": 12}}\n```', TOOLS);
    expect(r.calls).toEqual([{ name: 'click', arguments: { ref: 12 } }]);
    expect(r.text).toBe('I will open it.');
  });
  it('accepts name/arguments, function wrappers, <tool_call> tags and arrays', () => {
    expect(parseToolCalls('<tool_call>{"name":"navigate","arguments":{"url":"https://x.test"}}</tool_call>', TOOLS).calls).toEqual([{ name: 'navigate', arguments: { url: 'https://x.test' } }]);
    expect(parseToolCalls('```json\n{"function":{"name":"click","arguments":"{\\"ref\\":3}"}}\n```', TOOLS).calls).toEqual([{ name: 'click', arguments: { ref: 3 } }]);
    expect(parseToolCalls('```json\n[{"tool":"click","args":{"ref":1}},{"tool":"read_page","args":{}}]\n```', TOOLS).calls).toHaveLength(2);
  });
  it('repairs trailing commas, single quotes, unquoted keys, comments and smart quotes', () => {
    const r = parseToolCalls("```json\n{tool: 'type', // note\n args: {ref: 4, text: “hello”,},}\n```", TOOLS);
    expect(r.calls).toEqual([{ name: 'type', arguments: { ref: 4, text: 'hello' } }]);
    expect(JSON.parse(repairJson("{'a': 'it\\'s',}"))).toEqual({ a: "it's" });
  });
  it('finds bare JSON objects without fences, and inline args', () => {
    expect(parseToolCalls('Sure: {"tool": "click", "ref": 7} done', TOOLS).calls).toEqual([{ name: 'click', arguments: { ref: 7 } }]);
  });
  it('reports attempted-but-broken calls so the loop can retry once with the error', () => {
    const r = parseToolCalls('```json\n{"tool": "click", "args": {"ref": 12\n```', TOOLS);
    expect(r.calls).toEqual([]);
    expect(r.attempted).toBe(true);
    expect(r.error).toMatch(/Invalid JSON/);
  });
  it('rejects unknown tools with the list of valid ones', () => {
    const r = parseToolCalls('```json\n{"tool":"fly","args":{}}\n```', TOOLS);
    expect(r.error).toBe('Unknown tool "fly". Available: click, type, navigate, read_page.');
  });
  it('plain answers are not attempts', () => {
    expect(parseToolCalls('The folder contains 3 files.', TOOLS)).toEqual({ calls: [], attempted: false, error: undefined, text: 'The folder contains 3 files.' });
  });
  it('documents every tool with its schema', () => {
    expect(fallbackInstructions([{ name: 'click', description: 'Click.', schema: { type: 'object' } }])).toContain('- click: Click.\n  args schema: {"type":"object"}');
  });
});

describe('LoopDetector', () => {
  it('blocks a 3rd identical action after one that changed nothing', () => {
    const d = new LoopDetector();
    const k = LoopDetector.key('click', { ref: 12 });
    expect(d.check(k)).toBeNull();
    d.record(k, false);
    expect(d.check(k)).toBeNull();
    d.record(k, false);
    expect(d.check(k)).toMatch(/Loop detected: click\(ref=12\) has already run 2 times/);
  });
  it('allows repeats that keep changing the page (scrolling a long list), up to 4', () => {
    const d = new LoopDetector();
    const k = LoopDetector.key('scroll', { direction: 'down' });
    for (let i = 0; i < 4; i++) {
      expect(d.check(k)).toBeNull();
      d.record(k, true);
    }
    expect(d.check(k)).toMatch(/Loop detected/);
  });
  it('a different action resets the run; key ignores arg order', () => {
    const d = new LoopDetector();
    expect(LoopDetector.key('type', { text: 'a', ref: 1 })).toBe(LoopDetector.key('type', { ref: 1, text: 'a' }));
    const k = LoopDetector.key('click', { ref: 1 });
    d.record(k, false);
    d.record(LoopDetector.key('read_page', {}), undefined);
    d.record(k, false);
    expect(d.check(k)).toBeNull();
  });
});

const info = (o: Partial<ElementInfo>): ElementInfo => ({
  ref: 1, role: 'button', name: '', tag: 'button', isPassword: false, editable: false, inForm: false, isSubmit: false, download: false, disabled: false, pageHasPaymentFields: false, url: 'https://x.test/', title: 'X', ...o,
});

describe('risk classification', () => {
  it.each([
    ['Delete', 'delete'],
    ['Move to', 'move'],
    ['Share', 'share'],
    ['Copy link', 'share'],
    ['Send', 'send-message'],
    ['Place order ($147.00)', 'purchase'],
    ['Download', 'download'],
  ])('"%s" is always sensitive (%s)', (name, cat) => {
    expect(classifyClick(info({ name }))).toMatchObject({ level: 'sensitive', category: cat });
  });
  it('opening and navigating never ask', () => {
    expect(classifyClick(info({ name: 'Security', rowName: 'Security | Dec 3' })).level).toBe('open');
    expect(classifyClick(info({ role: 'link', name: 'Pricing', href: 'https://x.test/pricing' })).level).toBe('open');
    expect(classifyClick(info({ name: 'Cancel', dialogName: 'Delete notes.txt?' })).level).toBe('open');
  });
  it('generic confirm buttons inherit the dialog purpose', () => {
    expect(classifyClick(info({ name: 'OK', dialogName: 'Delete 1 item?' }))).toMatchObject({ level: 'sensitive', category: 'delete' });
    expect(classifyClick(info({ name: 'Send', dialogName: 'Share "Security"' }))).toMatchObject({ level: 'sensitive', category: 'share' });
  });
  it('form submits are changes; submits on payment pages are payments', () => {
    expect(classifyClick(info({ name: 'Save changes', isSubmit: true, inForm: true })).level).toBe('change');
    expect(classifyClick(info({ name: 'Continue', isSubmit: true, inForm: true, pageHasPaymentFields: true }))).toMatchObject({ level: 'sensitive', category: 'payment' });
  });
  it('typing is a change; passwords and sending messages are sensitive', () => {
    expect(classifyType(info({ role: 'textbox', name: 'Email', tag: 'input', editable: true }), 'a@b.c', false).level).toBe('change');
    expect(classifyType(info({ role: 'textbox', name: 'Password', tag: 'input', editable: true, isPassword: true }), 'x', false)).toMatchObject({ level: 'sensitive', category: 'password' });
    expect(classifyType(info({ role: 'textbox', name: 'Write a message', tag: 'div', editable: true }), 'hi', true)).toMatchObject({ level: 'sensitive', category: 'send-message' });
  });
  it('Delete key outside a text field is a delete', () => {
    expect(classifyKey('Delete', info({ name: 'notes.txt', rowName: 'notes.txt' }))).toMatchObject({ level: 'sensitive', category: 'delete' });
    expect(classifyKey('Backspace', info({ role: 'textbox', editable: true, tag: 'input', name: 'Search' })).level).toBe('change');
    expect(classifyKey('Escape', null).level).toBe('open');
  });
});

describe('site permissions', () => {
  it('defaults to ask, matches parent domains, ignores non-web URLs', () => {
    const modes = { 'sharepoint.com': 'auto', 'bank.example': 'blocked' } as const;
    expect(modeFor(modes, 'https://contoso.sharepoint.com/x')).toBe('auto');
    expect(modeFor(modes, 'https://online.bank.example/')).toBe('blocked');
    expect(modeFor(modes, 'https://new-site.test/')).toBe('ask');
    expect(siteKey('chrome://settings')).toBeNull();
  });
});

describe('verification', () => {
  const state = (o: Partial<PageState> = {}): PageState => ({ url: 'https://x.test/a', title: 'A', focused: '', pageId: 'p1', scroll: '0', ...o });
  it('says NO VISIBLE CHANGE when nothing moved (ignoring offscreen/focus markers)', () => {
    const c = describeChange({ state: state(), outline: '[1] button "Go" (offscreen)' }, { state: state(), outline: '[1] button "Go"' });
    expect(c.changed).toBe(false);
    expect(c.text).toMatch(/^NO VISIBLE CHANGE/);
    expect(c.text).toMatch(/Do not repeat the same action/);
  });
  it('reports navigation, new content and focus', () => {
    const c = describeChange(
      { state: state(), outline: '[1] heading "My files" level=1' },
      { state: state({ url: 'https://x.test/a?folder=Security', title: 'Security', focused: 'textbox "Search"' }), outline: '[9] heading "Security" level=1\n[10] button "Access review.xlsx"' },
    );
    expect(c.changed).toBe(true);
    expect(c.text).toContain('Navigated to https://x.test/a?folder=Security ("Security").');
    expect(c.text).toContain('+ [10] button "Access review.xlsx"');
    expect(c.text).toContain('Focus is now on textbox "Search".');
  });
  it('focus moving to a clicked button is not a change; focus entering a text field is', () => {
    const before = { state: state({ focused: '' }), outline: 'x' };
    expect(describeChange(before, { state: state({ focused: 'button "Refresh"' }), outline: 'x' }).changed).toBe(false);
    expect(describeChange(before, { state: state({ focused: 'textbox "Search"' }), outline: 'x' }).changed).toBe(true);
  });
  it('a scrolled container counts as a change', () => {
    const c = describeChange({ state: state({ scroll: '0,0' }), outline: 'x' }, { state: state({ scroll: '0,880' }), outline: 'x' });
    expect(c).toMatchObject({ changed: true });
    expect(c.text).toContain('Scroll position changed (0,0 → 0,880).');
  });
  it('diffOutline lists added and removed lines', () => {
    expect(diffOutline('a\nb', 'b\nc')).toEqual({ added: ['c'], removed: ['a'] });
  });
});

describe('key combos', () => {
  it('Enter produces keyDown with \\r text and keyUp', () => {
    expect(parseCombo('Enter').map((s) => [s.type, s.key, s.text])).toEqual([['keyDown', 'Enter', '\r'], ['keyUp', 'Enter', undefined]]);
  });
  it('Control+a holds the modifier and sends the selectAll command (works on macOS too)', () => {
    const steps = parseCombo('Control+a');
    expect(steps.map((s) => [s.type, s.key, s.modifiers])).toEqual([['rawKeyDown', 'Control', 2], ['rawKeyDown', 'a', 2], ['keyUp', 'a', 2], ['keyUp', 'Control', 0]]);
    expect(steps[1]?.commands).toEqual(['selectAll']);
    expect(steps[1]?.text).toBeUndefined();
  });
  it('Shift+Tab, aliases, function keys, and the + key itself', () => {
    expect(parseCombo('Shift+Tab')[1]).toMatchObject({ key: 'Tab', modifiers: 8 });
    expect(parseCombo('Esc')[0]).toMatchObject({ key: 'Escape', windowsVirtualKeyCode: 27 });
    expect(parseCombo('F5')[0]).toMatchObject({ key: 'F5', windowsVirtualKeyCode: 116 });
    expect(parseCombo('Control++')[1]).toMatchObject({ key: '+', modifiers: 2 });
  });
  it('rejects unknown keys and modifiers clearly', () => {
    expect(() => parseCombo('Hyper+a')).toThrow(/Unknown modifier "Hyper"/);
    expect(() => parseCombo('Banana')).toThrow(/Unknown key "Banana"/);
  });
});

describe('fallback parser keeps URLs intact', () => {
  it('does not treat https:// as a comment', () => {
    expect(parseToolCalls('```json\n{"tool":"navigate","args":{"url":"https://example.com/a"}} // go\n```', TOOLS).calls).toEqual([{ name: 'navigate', arguments: { url: 'https://example.com/a' } }]);
  });
});
