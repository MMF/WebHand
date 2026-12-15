import { describe, expect, it } from 'vitest';
import { addEvidence, noEvidence } from '../../src/agent/claimGuard';
import { checkClaims, mightClaim, parseClaims } from '../../src/agent/claims';
import { validateArgs } from '../../src/shared/validate';
import done from '../../src/tools/done';

const none = { opened: [], unknown: [] };
const log = (...calls: [string, object?, object?, number?][]) => {
  const ev = noEvidence();
  for (const [tool, result, args, openedTabs] of calls) addEvidence(ev, tool, { changed: true, ...result }, { args: args as Record<string, unknown>, openedTabs });
  return ev;
};

describe('claims against the tool log', () => {
  it('closed tabs: none, too few, uncounted with some left, and right', () => {
    const three = log(['tabs_close_all_opened', { closedTabs: 3 }]);
    expect(checkClaims([{ type: 'close_tabs', count: 3 }], noEvidence(), { opened: ['a', 'b'], unknown: [] })).toMatch(/closed a tab, and 2 tabs are still open.*"a", "b"/);
    expect(checkClaims([{ type: 'close_tabs' }], noEvidence(), none)).toMatch(/or checked which tabs are open/);
    expect(checkClaims([{ type: 'close_tabs', count: 5 }], three, none)).toBe('tool calls in this task closed 3 tabs, not 5');
    expect(checkClaims([{ type: 'close_tabs' }], three, { opened: ['x'], unknown: [] })).toMatch(/1 that WebHand opened is still open: "x"/);
    expect(checkClaims([{ type: 'close_tabs', count: 3 }], three, { opened: ['x'], unknown: [] })).toBeNull();
    // "They are already closed", after looking.
    expect(checkClaims([{ type: 'close_tabs' }], log(['tabs_list']), none)).toBeNull();
  });
  it('opened tabs are counted', () => {
    const ev = log(['tabs_create', {}, {}, 1], ['click', {}, {}, 1]);
    expect(checkClaims([{ type: 'open_tabs', count: 2 }], ev, none)).toBeNull();
    expect(checkClaims([{ type: 'open_tabs', count: 3 }], ev, none)).toMatch(/opened 2 tabs, not 3/);
  });
  it('a created file needs an action that worked, and its name somewhere in it', () => {
    const claim = [{ type: 'create_file' as const, name: 'My Big Test.docx' }];
    expect(checkClaims(claim, log(['read_page'], ['tabs_create']), none)).toMatch(/no tool call.*create file "My Big Test.docx"/);
    expect(checkClaims(claim, log(['click', { changed: false }]), none)).toMatch(/no tool call/);
    expect(checkClaims(claim, log(['click', {}, { ref: 1 }], ['type', {}, { text: 'Other' }]), none)).toMatch(/that name/);
    expect(checkClaims(claim, log(['type', {}, { ref: 1, text: 'My Big Test' }]), none)).toBeNull();
    expect(checkClaims([{ type: 'create_folder', name: 'خطط 2027' }], log(['click', { content: '[3] row "خطط 2027"' }]), none)).toBeNull();
  });
  it('uploads, sends and the rest need a tool that can do them', () => {
    expect(checkClaims([{ type: 'upload_file' }], log(['click']), none)).not.toBeNull();
    expect(checkClaims([{ type: 'send_message', name: 'Bob' }], log(['navigate']), none)).not.toBeNull();
    expect(checkClaims([{ type: 'send_message', name: 'Bob' }], log(['click']), none)).toBeNull();
    expect(checkClaims([{ type: 'other' }], log(['done'], ['notes']), none)).not.toBeNull();
    expect(checkClaims([], noEvidence(), { opened: ['a'], unknown: [] })).toBeNull();
  });
});

describe('which answers get the follow-up', () => {
  it.each(['أغلقت جميع التبويبات', 'تم الإغلاق', '已关闭所有标签页', 'Alle Tabs wurden geschlossen.', 'He cerrado todas las pestañas.', "I've renamed the report for you.", 'The folder has been moved to the archive.', 'Renamed the file and shared it with the team.'])('yes: %s', (s) => expect(mightClaim(s)).toBe(true));
  it.each(['PERIWINKLE', 'ZEBRA 47', '42', 'The article is about the history of tea and how it came to Europe.', 'I checked the page and it has 3 files.', 'You can close them with the button on the right of the bar.'])('no: %s', (s) => expect(mightClaim(s)).toBe(false));
  it('reads the reply, and rejects nonsense', () => {
    expect(parseClaims('```json\n{"actions_claimed":[{"type":"close_tabs","count":"3"}]}\n```')).toEqual([{ type: 'close_tabs', count: 3 }]);
    expect(parseClaims('{"actions_claimed":[{"type":"dance"}]}')).toBeNull();
    expect(parseClaims('sorry')).toBeNull();
  });
});

it('done requires the list, and takes it as JSON text too', () => {
  expect(validateArgs(done.schema, { summary: 'x' })).toEqual({ ok: false, errors: ['actions_claimed: required'] });
  expect(validateArgs(done.schema, { summary: 'x', actions_claimed: '[{"type":"delete"}]' })).toEqual({ ok: true, value: { summary: 'x', actions_claimed: [{ type: 'delete' }] } });
});
