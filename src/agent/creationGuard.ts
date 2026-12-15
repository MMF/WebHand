/**
 * Stops duplicate creations. Small models often don't notice that "New → Word document"
 * worked (it opened a new tab) and do it again. Once an action that creates, sends, uploads
 * or submits has had a visible effect, doing the same kind again in the same task is
 * blocked unless the model gives a reason.
 */
const VERB = /\b(new|create|add|blank|upload|send|submit|post|publish|save( as)?|duplicate|make a copy|copy to|compose|reply|invite|book|order|buy|place order)\b/i;
/** Nouns that create something when chosen from a menu ("New → Word document"). */
const MENU_NOUN = /\b(document|workbook|presentation|spreadsheet|folder|form|notebook|file|page|list|note|event|meeting|task|doc|sheet|slides?)\b/i;

export interface Target {
  role: string;
  name: string;
}

/** The creation "kind" of an action, or null if it doesn't create anything. */
export function creationKind(tool: string, target: Target | null, opts: { submit?: boolean } = {}): string | null {
  if (tool === 'upload_file') return `upload_file to ${target ? `${target.role} "${target.name}"` : 'the page'}`;
  if (!target) return null;
  const label = `${target.role} "${target.name}"`;
  if (tool === 'type') return opts.submit ? `type+submit into ${label}` : null;
  if (tool !== 'click') return null;
  if (VERB.test(target.name)) return `click ${label}`;
  if (/^menuitem/.test(target.role) && MENU_NOUN.test(target.name)) return `click ${label}`;
  return null;
}

export class CreationGuard {
  private readonly done = new Map<string, string>();

  /** A message for the model if this would repeat a creation that already had an effect. */
  check(kind: string | null, reason: string | undefined): string | null {
    if (!kind) return null;
    const evidence = this.done.get(kind);
    if (evidence === undefined) return null;
    if (reason && reason.trim().length >= 10) return null;
    return [
      `Not done: "${kind}" already ran in this task and had an effect (${evidence}).`,
      'Doing it again would probably create a duplicate. First check whether the first attempt worked: look for a new tab (switch_tab), a new item in the list, or a confirmation message.',
      'If it really failed, call the tool again with "reason" saying why a second one is needed.',
    ].join(' ');
  }

  record(kind: string | null, evidence: string | undefined): void {
    if (kind && evidence) this.done.set(kind, evidence);
  }
}
