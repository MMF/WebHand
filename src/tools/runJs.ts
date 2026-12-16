import { describeDialog } from '../shared/dialogs';
import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'run_js',
  description: 'Run JavaScript in the page and `return` a value, only when no other tool can do it.',
  schema: {
    type: 'object',
    properties: {
      code: { type: 'string' },
    },
    required: ['code'],
  },
  // Turning the tool on is the user's decision; after that it follows the site's mode.
  requiresApproval({ code }) {
    const preview = code.length > 300 ? `${code.slice(0, 300)}…` : code;
    return { reason: 'run-js', level: 'change', summary: `Run JavaScript in this page:\n${preview}` };
  },
  async execute({ code }, ctx) {
    if (!ctx.settings.allowRunJs) return { ok: false, error: { code: 'UNKNOWN', message: 'run_js is turned off in WebHand settings. Use the other tools.' } };
    const s = await ctx.act.devtools();
    const watch = s.nextDialog();
    const run = s.send<{ result?: { value?: unknown; description?: string; type?: string }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression: `(async () => {\n${code}\n})()`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
      timeout: 10_000,
    });
    run.catch(() => {}); // with a dialog open it only settles later
    // alert() and friends block the script, and with it this call, until they are answered.
    const res = await Promise.race([run, watch.promise.then(() => null)]).finally(watch.cancel);
    if (!res) {
      const d = s.dialog;
      return { ok: true, content: `The script is still running. ${d ? describeDialog(d) : 'A dialog opened and was closed again.'}`, summary: 'A dialog opened while the script ran.', changed: true };
    }
    if (res.exceptionDetails) {
      return { ok: false, error: { code: 'UNKNOWN', message: `The script threw: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? 'error'}`.slice(0, 1000) } };
    }
    const v = res.result?.value;
    const text = v === undefined ? (res.result?.description ?? 'undefined') : typeof v === 'string' ? v : JSON.stringify(v, null, 1);
    const tab = await ctx.page.getTab();
    return {
      ok: true,
      content: `Result:\n${wrapUntrusted(text.length > 8000 ? `${text.slice(0, 8000)}…` : text, { url: tab.url ?? '', title: 'run_js result' })}`,
      summary: `Ran JavaScript (${text.length} characters of result).`,
      changed: true,
    };
  },
});
