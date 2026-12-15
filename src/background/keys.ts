/** Parse "Control+Shift+a" style combos into CDP Input.dispatchKeyEvent sequences. */

export interface KeyDef {
  key: string;
  code: string;
  keyCode: number;
  text?: string;
}

const NAMED: Record<string, KeyDef> = {
  enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  home: { key: 'Home', code: 'Home', keyCode: 36 },
  end: { key: 'End', code: 'End', keyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
};
const ALIASES: Record<string, string> = { return: 'enter', esc: 'escape', del: 'delete', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', spacebar: 'space', ' ': 'space' };
const MODS: Record<string, { bit: number; def: KeyDef }> = {
  alt: { bit: 1, def: { key: 'Alt', code: 'AltLeft', keyCode: 18 } },
  option: { bit: 1, def: { key: 'Alt', code: 'AltLeft', keyCode: 18 } },
  control: { bit: 2, def: { key: 'Control', code: 'ControlLeft', keyCode: 17 } },
  ctrl: { bit: 2, def: { key: 'Control', code: 'ControlLeft', keyCode: 17 } },
  meta: { bit: 4, def: { key: 'Meta', code: 'MetaLeft', keyCode: 91 } },
  cmd: { bit: 4, def: { key: 'Meta', code: 'MetaLeft', keyCode: 91 } },
  command: { bit: 4, def: { key: 'Meta', code: 'MetaLeft', keyCode: 91 } },
  shift: { bit: 8, def: { key: 'Shift', code: 'ShiftLeft', keyCode: 16 } },
};
/** Editing shortcuts sent as CDP commands too, so Ctrl+A works on macOS as well. */
const COMMANDS: Record<string, string> = { a: 'selectAll', c: 'copy', v: 'paste', x: 'cut', z: 'undo', y: 'redo' };

function charDef(ch: string, shift: boolean): KeyDef | null {
  if (/^[a-z]$/i.test(ch)) {
    const lower = ch.toLowerCase();
    const text = shift ? lower.toUpperCase() : ch;
    return { key: text, code: `Key${lower.toUpperCase()}`, keyCode: lower.toUpperCase().charCodeAt(0), text };
  }
  if (/^[0-9]$/.test(ch)) return { key: ch, code: `Digit${ch}`, keyCode: ch.charCodeAt(0), text: ch };
  if (ch.length === 1) return { key: ch, code: '', keyCode: 0, text: ch };
  return null;
}

export interface KeyStep {
  type: 'keyDown' | 'rawKeyDown' | 'keyUp';
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  modifiers: number;
  text?: string;
  commands?: string[];
}

export function parseCombo(combo: string): KeyStep[] {
  const parts = combo.split(/\+(?!$)/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Empty key combination.');
  const mainRaw = parts.pop() ?? '';
  let modifiers = 0;
  const mods: KeyDef[] = [];
  for (const p of parts) {
    const m = MODS[p.toLowerCase()];
    if (!m) throw new Error(`Unknown modifier "${p}". Use Control, Shift, Alt or Meta.`);
    modifiers |= m.bit;
    mods.push(m.def);
  }
  const lower = mainRaw.toLowerCase();
  const fnKey = /^f([1-9]|1[0-2])$/.exec(lower);
  const named = NAMED[ALIASES[lower] ?? lower];
  const main: KeyDef | null = named ?? (fnKey ? { key: mainRaw.toUpperCase(), code: mainRaw.toUpperCase(), keyCode: 111 + Number(fnKey[1]) } : charDef(mainRaw, (modifiers & 8) !== 0));
  if (!main) throw new Error(`Unknown key "${mainRaw}".`);

  const steps: KeyStep[] = [];
  let held = 0;
  for (const m of mods) {
    held |= MODS[m.key.toLowerCase()]?.bit ?? 0;
    steps.push({ type: 'rawKeyDown', key: m.key, code: m.code, windowsVirtualKeyCode: m.keyCode, modifiers: held });
  }
  const shortcut = (modifiers & (2 | 4)) !== 0;
  const text = shortcut ? undefined : main.text;
  const command = shortcut ? COMMANDS[lower] : undefined;
  steps.push({
    type: text ? 'keyDown' : 'rawKeyDown',
    key: main.key,
    code: main.code,
    windowsVirtualKeyCode: main.keyCode,
    modifiers,
    ...(text ? { text } : {}),
    ...(command ? { commands: [command] } : {}),
  });
  steps.push({ type: 'keyUp', key: main.key, code: main.code, windowsVirtualKeyCode: main.keyCode, modifiers });
  for (const m of [...mods].reverse()) {
    held &= ~(MODS[m.key.toLowerCase()]?.bit ?? 0);
    steps.push({ type: 'keyUp', key: m.key, code: m.code, windowsVirtualKeyCode: m.keyCode, modifiers: held });
  }
  return steps;
}
