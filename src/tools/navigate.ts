import { getSiteMode } from '../shared/permissions';
import { actionResult } from './actionResult';
import { defineTool } from './types';

export default defineTool({
  name: 'navigate',
  description: 'Go to a URL in the current tab, or "back" / "forward" in its history.',
  schema: {
    type: 'object',
    properties: { url: { type: 'string', description: 'Absolute http(s) URL, "back" or "forward".' } },
    required: ['url'],
  },
  requiresApproval: false,
  async execute({ url }, ctx) {
    let target = url.trim();
    if (target !== 'back' && target !== 'forward') {
      if (!/^[a-z][\w+.-]*:/i.test(target)) target = `https://${target}`;
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        return { ok: false, error: { code: 'UNKNOWN', message: `"${url}" is not a valid URL.` } };
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: { code: 'UNKNOWN', message: `Only http and https URLs can be opened (got ${parsed.protocol}).` } };
      }
      if ((await getSiteMode(target)) === 'blocked') {
        return { ok: false, error: { code: 'PAGE_RESTRICTED', message: `${parsed.hostname} is blocked in LocalPilot's site permissions. Tell the user.` } };
      }
    }
    return actionResult(`Navigated to ${target}.`, await ctx.act.navigate(target));
  },
});
