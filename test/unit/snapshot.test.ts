// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { RefRegistry } from '../../src/content/refs';
import { snapshotTree, type Geometry } from '../../src/content/snapshot';

/** jsdom has no layout: everything is "on screen" unless data-y says otherwise. */
const geo: Geometry = {
  rect: (el) => {
    const y = el.getAttribute('data-y');
    return y === null ? null : { x: 0, y: Number(y), width: 100, height: 20 };
  },
  viewport: { width: 1280, height: 800 },
};

let refs: RefRegistry;
const snap = (html: string, filter: 'all' | 'interactive' = 'all', maxChars = 20_000) => {
  document.body.innerHTML = html;
  return snapshotTree(document, { filter, maxChars }, refs, geo);
};

beforeEach(() => {
  refs = new RefRegistry();
});

describe('snapshotTree', () => {
  it('renders the spec examples: button, textbox with value, link with href', () => {
    const { text } = snap(`
      <button>Sign in</button>
      <label for="e">Email</label><input id="e" type="email">
      <a href="/pricing">Pricing</a>`);
    expect(text).toBe(['[1] button "Sign in"', '[2] textbox "Email" value="" type=email', '[3] link "Pricing" → /pricing'].join('\n'));
  });

  it('includes headings with level, states, and landmark nesting', () => {
    const { text } = snap(`
      <nav aria-label="Main"><a href="/">Home</a></nav>
      <main>
        <h2>Settings</h2>
        <input type="checkbox" id="n" checked><label for="n">Notify me</label>
        <button aria-expanded="false" disabled>More</button>
      </main>`);
    expect(text).toContain('[1] navigation "Main"\n  [2] link "Home" → /');
    expect(text).toContain('[4] heading "Settings" level=2');
    expect(text).toContain('[5] checkbox "Notify me" checked');
    expect(text).toContain('[6] button "More" disabled collapsed');
  });

  it('never reveals password values', () => {
    const { text } = snap('<input type="password" aria-label="Password" value="hunter2">');
    expect(text).toBe('[1] textbox "Password" value="••••" type=password');
    expect(text).not.toContain('hunter2');
  });

  it('describes selects with value and options', () => {
    const { text } = snap('<label>Country <select><option>Egypt</option><option selected>Norway</option></select></label>');
    expect(text).toBe('[1] combobox "Country" value="Norway" options=[Egypt | Norway]');
  });

  it('skips hidden content: display:none, hidden, aria-hidden, input[type=hidden]', () => {
    const { text } = snap(`
      <div style="display:none"><button>A</button></div>
      <div hidden><button>B</button></div>
      <div aria-hidden="true"><button>C</button></div>
      <input type="hidden" value="x"><button>D</button>`);
    expect(text).toBe('[1] button "D"');
  });

  it('merges inline text into one line and keeps block text separate', () => {
    const { text } = snap('<p>Hello <b>big</b> world!</p><p>Second</p>');
    expect(text).toBe('Hello big world!\nSecond');
  });

  it('interactive filter drops plain text and headings', () => {
    const { text } = snap('<h1>Title</h1><p>Body</p><button>Go</button>', 'interactive');
    expect(text).toBe('[1] button "Go"');
  });

  it('folds table rows into one line, keeping controls inside them', () => {
    const { text } = snap(`
      <table aria-label="Files"><tbody>
        <tr><td><input type="checkbox" aria-label="Select report.pdf"></td><td>report.pdf</td><td>Dec 3</td></tr>
        <tr><td></td><td>Photos</td><td>Nov 1</td></tr>
      </tbody></table>`);
    expect(text).toBe(
      ['[1] table "Files"', '  [2] row "Select report.pdf | report.pdf | Dec 3"', '    [3] checkbox "Select report.pdf" unchecked', '  [4] row "Photos | Nov 1"'].join('\n'),
    );
  });

  it('handles ARIA grids (file-list apps) with buttons in gridcells', () => {
    const { text } = snap(`
      <div role="grid" aria-label="My files">
        <div role="row"><div role="gridcell"><button>Documents</button></div><div role="gridcell">Dec 3, 2026</div></div>
        <div role="row"><div role="gridcell"><button>budget.xlsx</button></div><div role="gridcell">Nov 20, 2026</div></div>
      </div>`);
    expect(text).toContain('row "Documents | Dec 3, 2026"');
    expect(text).toMatch(/\[\d+\] button "budget\.xlsx"/);
  });

  it('marks offscreen elements', () => {
    const { text } = snap('<button data-y="10">Top</button><button data-y="5000">Far</button>');
    expect(text).toBe('[1] button "Top"\n[2] button "Far" (offscreen)');
  });

  it('enters open shadow DOM, including slotted light DOM', () => {
    document.body.innerHTML = '<x-card><span slot="title">Slotted title</span></x-card>';
    const host = document.querySelector('x-card')!;
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<h3><slot name="title"></slot></h3><button>Inside shadow</button>';
    const { text } = snapshotTree(document, { filter: 'all', maxChars: 5000 }, refs, geo);
    expect(text).toContain('heading "Slotted title" level=3');
    expect(text).toContain('button "Inside shadow"');
  });

  it('reads same-origin iframes', () => {
    document.body.innerHTML = '<iframe title="Embedded form"></iframe>';
    const frame = document.querySelector('iframe')!;
    frame.contentDocument!.body.innerHTML = '<button>Inside frame</button>';
    const { text } = snapshotTree(document, { filter: 'all', maxChars: 5000 }, refs, geo);
    expect(text).toBe('[1] iframe "Embedded form"\n  [2] button "Inside frame"');
  });

  it('accessible names: aria-labelledby, aria-label, alt, title, placeholder', () => {
    const { text } = snap(`
      <span id="lbl">Search docs</span><input aria-labelledby="lbl">
      <button aria-label="Close"><svg></svg></button>
      <button><img alt="Settings"></button>
      <input placeholder="Your name">
      <div title="Tooltip text" role="button"></div>`);
    expect(text).toContain('textbox "Search docs"');
    expect(text).toContain('button "Close"');
    expect(text).toContain('button "Settings"');
    expect(text).toContain('textbox "Your name"');
    expect(text).toContain('button "Tooltip text"');
  });

  it('spots clickable divs (tabindex/onclick) but not wrappers around real controls', () => {
    const { text } = snap('<div tabindex="0">Open menu</div><div onclick="x()"><button>Real</button></div>');
    expect(text).toBe('[1] clickable "Open menu"\n[2] button "Real"');
  });

  it('stops at maxChars and reports truncation', () => {
    const buttons = Array.from({ length: 50 }, (_, i) => `<button>Button number ${i}</button>`).join('');
    const res = snap(buttons, 'all', 200);
    expect(res.truncated).toBe(true);
    expect(res.text.length).toBeLessThanOrEqual(200);
    expect(res.elements).toBeGreaterThan(3);
  });
});

describe('RefRegistry', () => {
  it('keeps the same ref for the same element across snapshots', () => {
    const first = snap('<button id="a">A</button><button id="b">B</button>');
    const b = document.getElementById('b')!;
    document.body.insertBefore(Object.assign(document.createElement('button'), { textContent: 'New' }), b);
    const second = snapshotTree(document, { filter: 'all', maxChars: 5000 }, refs, geo);
    expect(first.text).toContain('[2] button "B"');
    expect(second.text).toContain('[2] button "B"');
    expect(second.text).toContain('[3] button "New"');
  });

  it('resolves refs to live elements and returns null once removed', () => {
    snap('<button id="x">X</button>');
    const el = document.getElementById('x')!;
    expect(refs.get(1)).toBe(el);
    el.remove();
    expect(refs.get(1)).toBeNull();
    refs.prune();
    expect(refs.size).toBe(0);
  });

  it('a new registry (new document) does not resolve old refs', () => {
    snap('<button>X</button>');
    expect(new RefRegistry().get(1)).toBeNull();
  });
});

describe('labels and secrets', () => {
  it('never leaks a password through a wrapping label, and shows label text once', () => {
    const { text } = snap('<label>Password <input type="password" value="s3cret"></label><label>Name <input value="Ada"></label>');
    expect(text).not.toContain('s3cret');
    expect(text).toBe('[1] textbox "Password" value="••••" type=password\n[2] textbox "Name" value="Ada"');
  });
  it('names radios and checkboxes by their label only', () => {
    const { text } = snap('<label><input type="radio" value="free" checked> Free</label><label><input type="checkbox"> News</label>');
    expect(text).toBe('[1] radio "Free" checked\n[2] checkbox "News" unchecked');
  });
  it('shows only the summary of a closed <details>', () => {
    const { text } = snap('<details><summary>More</summary><label>Token <input></label></details><details open><summary>Open</summary><button>Inside</button></details>');
    expect(text).toBe('[1] button "More" collapsed\n[2] button "Open" expanded\n[3] button "Inside"');
  });
});

describe('draggable elements', () => {
  it('get a ref and a draggable state, named by their text', () => {
    document.body.innerHTML = '<div role="list" aria-label="To do"><div role="listitem" draggable="true">Task A</div></div><img src="x.png" alt="logo">';
    const { text } = snapshotTree(document, { filter: 'all', maxChars: 5000 }, new RefRegistry(), geo);
    expect(text).toMatch(/\[\d+\] \w+ "Task A" draggable/);
    expect(text).not.toMatch(/img.*draggable/);
  });
});

describe('trees and icon-only controls', () => {
  const ztree = (name: string, state: string, branch = '') =>
    `<li tabindex="0"><span class="button switch center_${state}"></span><a onclick="x()" target="_blank"><span class="button ico_${state}"></span><span class="node_name">${name}</span></a>${branch && `<ul>${branch}</ul>`}</li>`;

  it('zTree: every node gets its own ref and state, not one line for the whole branch', () => {
    const { text } = snap(`<ul class="ztree">${ztree('DEFAULT (24)', 'open', ztree('AE (5)', 'close') + ztree('SA-Test', 'docu'))}</ul>`);
    expect(text).toBe('[1] clickable "DEFAULT (24)" expanded\n[2] clickable "AE (5)" collapsed\n[3] clickable "SA-Test"');
  });

  it('ARIA tree: an item is named by its own label and its children are listed', () => {
    const { text } = snap('<div role="tree"><div role="treeitem" aria-expanded="true"><div>SA</div><div role="group"><div role="treeitem">SA-Test</div></div></div></div>');
    expect(text).toBe('[1] tree\n  [2] treeitem "SA" expanded\n    [3] treeitem "SA-Test"');
  });

  it('a clickable item keeps its own text next to the clickable items inside it, and ignores hidden ones', () => {
    const { text } = snap('<div onclick="x()">Card <span tabindex="0">Info</span></div><div onclick="x()">Menu<ul hidden><li onclick="y()">Item</li></ul></div>');
    expect(text).toBe('[1] clickable "Card"\n  [2] clickable "Info"\n[3] clickable "Menu"');
  });

  it('names icon-only controls by their icon class', () => {
    const { text } = snap('<i class="fa fa-lg fa-search" onclick="x()"></i><button><i class="bi bi-trash"></i></button><a href="/t"><i class="fa fa-terminal"></i></a><i class="fa fa-star"></i>');
    expect(text).toBe('[1] clickable "search icon"\n[2] button "trash icon"\n[3] link "terminal icon" → /t');
  });

  it('leaves out a text input folded to nothing, but not a terminal textarea', () => {
    document.body.innerHTML = '<input style="opacity:0"><textarea style="opacity:0" aria-label="Terminal input"></textarea>';
    const { text } = snapshotTree(document, { filter: 'all', maxChars: 5000 }, refs, { ...geo, rect: () => ({ x: 0, y: 0, width: 0, height: 20 }) });
    expect(text).toContain('textbox "Terminal input"');
    expect(text.split('\n')).toHaveLength(1);
  });
});
