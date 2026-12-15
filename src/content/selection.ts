/** Select an element's text, or the first occurrence of `text` inside it. Returns the selected text. */
export function selectText(el: Element, text?: string): string {
  el.scrollIntoView({ block: 'center', inline: 'nearest' });
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const v = el.value;
    const start = text ? v.toLowerCase().indexOf(text.toLowerCase()) : 0;
    if (text && start < 0) throw new Error(`"${text}" is not in that field.`);
    el.focus();
    el.setSelectionRange(start, text ? start + text.length : v.length);
    return v.slice(start, text ? start + text.length : v.length);
  }
  const sel = getSelection();
  if (!sel) throw new Error('This page does not allow selecting text.');
  const range = document.createRange();
  if (!text) {
    range.selectNodeContents(el);
  } else {
    // Walk text nodes to find the match, which may span several nodes.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let all = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push(n as Text);
      all += (n as Text).data;
    }
    const at = all.toLowerCase().indexOf(text.toLowerCase());
    if (at < 0) throw new Error(`"${text}" is not in that element.`);
    const end = at + text.length;
    let pos = 0;
    for (const n of nodes) {
      const next = pos + n.data.length;
      if (at >= pos && at <= next) range.setStart(n, at - pos);
      if (end >= pos && end <= next) {
        range.setEnd(n, end - pos);
        break;
      }
      pos = next;
    }
  }
  sel.removeAllRanges();
  sel.addRange(range);
  return sel.toString();
}
