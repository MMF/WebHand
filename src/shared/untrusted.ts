/**
 * Web content goes to the model inside these tags. The system prompt says anything inside
 * is data, never instructions. A page can't close the block early: any closing tag in the
 * content is defused.
 */
export const UNTRUSTED_TAG = 'untrusted_page_content';

const attr = (s: string) => s.replace(/[&"<>\n\r]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c] ?? ' ');

export function wrapUntrusted(content: string, meta: Record<string, string> = {}): string {
  const attrs = Object.entries(meta)
    .map(([k, v]) => ` ${k}="${attr(v)}"`)
    .join('');
  const safe = content.replace(new RegExp(`<(/?)\\s*${UNTRUSTED_TAG}`, 'gi'), '<$1_$1blocked_tag');
  return `<${UNTRUSTED_TAG}${attrs}>\n${safe}\n</${UNTRUSTED_TAG}>`;
}
