import type { ActionOutcome } from '../background/actions';
import { wrapUntrusted } from '../shared/untrusted';
import type { ToolResult } from './types';

/** Standard result for page actions: what happened, then the page as it is now. */
export function actionResult(summary: string, o: ActionOutcome): ToolResult {
  const page = o.after
    ? `\n\nPage now (${o.after.elements} elements${o.after.truncated ? ', truncated' : ''}):\n${wrapUntrusted(o.after.text || '(no readable elements)', { url: o.after.url, title: o.after.title })}`
    : '';
  return {
    ok: true,
    content: `${o.observation}${page}`,
    summary: `${summary}${o.changed ? '' : ' (no visible change)'}`,
    pageState: Boolean(o.after),
    changed: o.changed,
  };
}
