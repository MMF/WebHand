import type { PageSnapshot } from '../shared/pageProtocol';
import { wrapUntrusted } from '../shared/untrusted';

/** The user turn as the model sees it: page outline first, then the request. */
export function composeUserMessage(
  userText: string,
  page: { snapshot?: PageSnapshot; url?: string; title?: string; error?: string },
  hasScreenshot: boolean,
  /** Dual-model mode: the vision model's description of the screenshot. */
  screenshotDescription?: string,
): string {
  const parts: string[] = [];
  if (page.snapshot) {
    const s = page.snapshot;
    const scroll = `scrolled ${s.viewport.scrollY}px of ${s.viewport.scrollHeight}px`;
    parts.push(
      `Current tab: ${s.title || '(untitled)'} — ${s.url}`,
      `Page outline (${s.elements} elements${s.truncated ? ', truncated' : ''}; ${scroll}):`,
      wrapUntrusted(s.text || '(no readable elements)', { url: s.url, title: s.title }),
    );
  } else if (page.url) {
    parts.push(`Current tab: ${page.title || '(untitled)'} — ${page.url}`, `(Page content unavailable: ${page.error ?? 'unknown reason'})`);
  }
  if (hasScreenshot) parts.push('A screenshot of the visible part of the tab is attached.');
  else if (screenshotDescription) {
    parts.push(
      'A separate vision model looked at a screenshot of the visible part of the tab and describes it:',
      wrapUntrusted(screenshotDescription, { url: page.snapshot?.url ?? page.url ?? '', title: page.snapshot?.title ?? page.title ?? '' }),
    );
  }
  parts.push(`User request: ${userText}`);
  return parts.join('\n\n');
}
