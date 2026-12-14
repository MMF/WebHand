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
