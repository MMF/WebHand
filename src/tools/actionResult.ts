import type { ActionOutcome } from '../background/actions';
import { wrapUntrusted } from '../shared/untrusted';
import type { ToolResult } from './types';

/** Standard result for page actions: what happened, then the page as it is now. */
export function actionResult(summary: string, o: ActionOutcome): ToolResult {
  const page = o.after
    ? `\n\nPage now (${o.after.elements} elements${o.after.truncated ? ', truncated' : ''}):\n${wrapUntrusted(o.after.text || '(no readable elements)', { url: o.after.url, title: o.after.title })}`
    : '';
  const newItems = /New items: (.+)/.exec(o.observation)?.[1];
  const evidence = o.newTabs?.length
    ? `opened a new tab ${o.newTabs.map((t) => `"${t.title || t.url}" (tab_id ${t.id})`).join(', ')}`
    : newItems
      ? `new items ${newItems}`
      : o.changed
        ? 'the page changed'
        : undefined;
  return {
    ok: true,
    content: `${o.observation}${page}`,
    summary: `${summary}${o.newTabs?.length ? ` Opened a new tab (tab_id ${o.newTabs.map((t) => t.id).join(', ')}).` : ''}${o.changed ? '' : ' (no visible change)'}`,
    pageState: Boolean(o.after),
    changed: o.changed,
    evidence,
  };
}
