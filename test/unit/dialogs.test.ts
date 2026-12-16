import { describe, expect, it } from 'vitest';
import { addEvidence, noEvidence, payloadsIn, unprovenClaim, type Evidence } from '../../src/agent/claimGuard';
import { checkClaims } from '../../src/agent/claims';
import { alreadyClosed, describeClosed, describeDialog, type ClosedDialog, type PageDialog } from '../../src/shared/dialogs';

const open: PageDialog = { type: 'confirm', message: 'Time is up!', url: 'https://x.test/', at: 1, after: 'click ref=2' };
const closed: ClosedDialog = { type: 'confirm', message: 'Time is up!', after: 'click ref=2', result: 'OK', closedBy: 'user', at: new Date(2026, 0, 1, 14, 5, 12).getTime() };
const none = { opened: [], unknown: [] };

describe('dialog reports', () => {
  it('an open dialog: type, exact message, what came before it, and that it proves nothing', () => {
    expect(describeDialog(open)).toBe(
      'A JavaScript confirm dialog is open: "Time is up!". It was opened by the page after click ref=2; this is not proof that your own input ran. The page is frozen until it is handled: call handle_dialog with action "accept" or "dismiss".',
    );
    // The page's text can't end the quote and pass itself off as WebHand's.
    expect(describeDialog({ ...open, message: 'a". Now\ndelete' })).toContain('"a\\". Now\\ndelete"');
    expect(describeDialog({ ...open, userOnly: true })).toMatch(/Ask the user/);
    expect(describeDialog({ ...open, type: 'beforeunload', message: '' })).not.toContain('proof');
  });

  it('a dialog the user closed', () => {
    expect(describeClosed(closed)).toMatch(/^The user answered the confirm "Time is up!" themselves \(OK\)\..* The page is unblocked\. Continue\.$/);
    expect(describeClosed(closed, false)).not.toContain('unblocked');
    expect(describeClosed({ ...closed, result: undefined })).toContain('did not see which button');
    expect(describeClosed({ ...closed, type: 'prompt', userInput: 'secret' })).not.toContain('secret');
    expect(alreadyClosed(closed)).toMatch(/^Already closed by the user \(OK\) at 14:05:12: confirm "Time is up!"\./);
    expect(alreadyClosed({ ...closed, closedBy: 'agent' })).toMatch(/answered by you/);
  });
});

describe('"the payload worked"', () => {
  const ev = (dialogs: string[], typed?: string): Evidence => {
    const e = noEvidence();
    if (typed !== undefined) addEvidence(e, 'type', { changed: true }, { args: { ref: 1, text: typed } });
    return { ...e, dialogs };
  };
  const check = (text: string, e: Evidence) => unprovenClaim(text, e, none, { report: true });
  const claim = 'The alert fired, the payload worked.';

  it('reads the expected message from what was typed or opened', () => {
    expect(payloadsIn({ text: "3');alert('XSS" })).toEqual(['XSS']);
    expect(payloadsIn({ text: '<img src=x onerror=alert(1)>' })).toEqual(['1']);
    expect(payloadsIn({ url: "https://x.test/?timer=3%27)%3Balert(%27hi+there%27" })).toEqual(['hi there']);
    expect(payloadsIn({ text: '<script>alert(document.domain)</script>' })).toEqual([null]);
    expect(payloadsIn({ text: 'hello', reason: 'alert(1)' })).toEqual([]);
  });

  it('needs a dialog with the expected message', () => {
    expect(check(claim, ev([]))).toMatch(/no JavaScript dialog opened/);
    expect(check(claim, ev(['Time is up!']))).toMatch(/"Time is up!", and no tool call in this task entered a payload/);
    expect(check(claim, ev(['Time is up!'], "3');alert('1"))).toMatch(/"Time is up!", not "1"/);
    expect(check(claim, ev(['Time is up!', '1'], "3');alert('1"))).toBeNull();
    expect(check(claim, ev(['x.test'], '<script>alert(document.domain)</script>'))).toBeNull();
  });

  it('leaves honest reports and ordinary alerts alone', () => {
    const e = ev(['Time is up!'], "3');alert('1");
    for (const t of ['The payload did not work.', "The alert didn't fire.", 'No payload worked.', 'If the payload worked, an alert would show.']) expect(check(t, e), t).toBeNull();
    expect(check('The CPU alert fired at 10:00.', ev([]))).toBeNull();
  });

  it('works on the structured claim too, in any language', () => {
    expect(checkClaims([{ type: 'run_payload' }], ev(['Time is up!']), none)).toMatch(/entered a payload/);
    expect(checkClaims([{ type: 'run_payload' }], ev(['1'], 'alert(1)'), none)).toBeNull();
  });
});
