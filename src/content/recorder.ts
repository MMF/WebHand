/**
 * Records the user's own actions as semantic steps (role + accessible name), for workflow
 * shortcuts. Only trusted events (real user input). Password values are never captured.
 */
import type { RecordedStep } from '../shared/recordings';
import { interactiveAncestor } from './actions';
import { accessibleName, getRole } from './roles';
import { setRecordingBadge } from './overlay';

type Step = Omit<RecordedStep, 'at' | 'thumb'>;
let on = false;
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

function target(el: Element): { role: string; name: string } {
  const role = getRole(el) ?? el.tagName.toLowerCase();
  const name = accessibleName(el, getRole(el)).replace(/\s+/g, ' ').trim().slice(0, 120);
  return { role, name };
}

function report(step: Step): void {
  void chrome.runtime.sendMessage({ type: 'record/step', step }).catch(() => {});
}

const isField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;

function onClick(e: MouseEvent): void {
  if (!e.isTrusted || !(e.target instanceof Element)) return;
  const el = interactiveAncestor(e.composedPath()[0] instanceof Element ? (e.composedPath()[0] as Element) : e.target);
  // Typing and choosing are recorded on change; a click into a field is just focus.
  if (isField(el) && !(el instanceof HTMLInputElement && /^(button|submit|reset|image)$/.test(el.type))) {
    if (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type)) return; // recorded on change
    return;
  }
  report({ kind: 'click', url: location.href, target: target(el) });
}

function onChange(e: Event): void {
  if (!e.isTrusted || !(e.target instanceof Element)) return;
  const el = e.target;
  if (el instanceof HTMLInputElement) {
    if (/^(checkbox|radio)$/.test(el.type)) return report({ kind: 'check', url: location.href, target: target(el), value: String(el.checked) });
    if (el.type === 'password') return report({ kind: 'type', url: location.href, target: target(el), secret: true });
    if (el.type === 'file') return report({ kind: 'click', url: location.href, target: target(el), value: 'chose a file' });
    return report({ kind: 'type', url: location.href, target: target(el), value: el.value });
  }
  if (el instanceof HTMLTextAreaElement) return report({ kind: 'type', url: location.href, target: target(el), value: el.value });
  if (el instanceof HTMLSelectElement) return report({ kind: 'select', url: location.href, target: target(el), value: el.selectedOptions[0]?.text ?? el.value });
}

/** Rich editors (contenteditable) don't fire change: record after a pause in typing. */
function onInput(e: Event): void {
  if (!e.isTrusted || !(e.target instanceof HTMLElement) || !e.target.isContentEditable) return;
  const el = e.target.closest('[contenteditable=""],[contenteditable="true"]') ?? e.target;
  clearTimeout(timers.get(el));
  timers.set(
    el,
    setTimeout(() => report({ kind: 'type', url: location.href, target: target(el), value: (el.textContent ?? '').slice(0, 500) }), 800),
  );
}

function onKey(e: KeyboardEvent): void {
  if (!e.isTrusted) return;
  const special = e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab' || ((e.ctrlKey || e.metaKey) && /^[a-z]$/i.test(e.key) && e.key.toLowerCase() !== 'v' && e.key.toLowerCase() !== 'c');
  if (!special) return;
  const el = e.target instanceof Element ? e.target : null;
  // Flush a pending field value first, so "type" comes before "press Enter".
  if (el && isField(el) && e.key === 'Enter' && !(el instanceof HTMLInputElement && el.type === 'password')) {
    report({ kind: 'type', url: location.href, target: target(el), value: el.value });
  }
  const combo = `${e.ctrlKey ? 'Control+' : ''}${e.metaKey ? 'Meta+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey && e.key.length > 1 ? 'Shift+' : ''}${e.key}`;
  report({ kind: 'key', url: location.href, value: combo, ...(el && el !== document.body ? { target: target(el) } : {}) });
}

function onSubmit(e: SubmitEvent): void {
  if (!e.isTrusted || !(e.target instanceof HTMLFormElement)) return;
  report({ kind: 'submit', url: location.href, target: target(e.target) });
}

function onMouseUp(e: MouseEvent): void {
  if (!e.isTrusted) return;
  setTimeout(() => {
    const text = getSelection()?.toString().trim() ?? '';
    if (text.length >= 3) report({ kind: 'select-text', url: location.href, value: text.slice(0, 300) });
  }, 0);
}

export function setRecording(next: boolean): void {
  if (next === on) return;
  on = next;
  const opts = { capture: true, passive: true } as const;
  const m = next ? addEventListener : removeEventListener;
  m('click', onClick as EventListener, opts);
  m('change', onChange, opts);
  m('input', onInput, opts);
  m('keydown', onKey as EventListener, opts);
  m('submit', onSubmit as EventListener, opts);
  m('mouseup', onMouseUp as EventListener, opts);
  setRecordingBadge(next);
}
