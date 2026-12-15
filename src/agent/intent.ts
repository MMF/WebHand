/**
 * Does this request need to *see* the page, not just read it? Used to switch the
 * screenshot toggle on automatically (the user can switch it off again). Deliberately
 * conservative: words like "photo" or "image" are left out because they're often names
 * ("my Photos folder").
 */
const VISUAL = new RegExp(
  [
    String.raw`look(s|ing)?\s+like`,
    String.raw`how\s+(does|do|did|will|would)\s+([\w'-]+\s+){1,4}look`,
    String.raw`looks?\s+(good|bad|off|broken|wrong|weird|ok(ay)?)`,
    'layout',
    'design',
    String.raw`visual(ly)?`,
    'appearance',
    String.raw`colou?rs?`,
    String.raw`styl(e|ed|ing)`,
    String.raw`screen\s?shot`,
    String.raw`on\s+(the|my)\s+screen`,
    String.raw`charts?`,
    String.raw`graphs?`,
    String.raw`aligned|alignment|spacing`,
  ]
    .map((p) => `\\b(${p})\\b`)
    .join('|'),
  'i',
);

export function wantsScreenshot(text: string): boolean {
  return VISUAL.test(text);
}

/** Does this request ask the agent to *do* something on the page (multi-step actions)? */
const ACTION = /\b(open|click|press|go\s+to|navigate|visit|fill(\s+in|\s+out)?|type|enter|select|choose|check|uncheck|delete|remove|move|rename|share|upload|download|send|reply|submit|sign\s+(in|up)|log\s*in|book|order|buy|add\s+to|create|scroll|search\s+for|sort|filter)\b/i;

export function looksLikeAction(text: string): boolean {
  return ACTION.test(text);
}
