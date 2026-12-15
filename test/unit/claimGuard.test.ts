import { describe, expect, it } from 'vitest';
import { addEvidence, noEvidence, unprovenClaim, type Evidence } from '../../src/agent/claimGuard';
import { buildSystemPrompt } from '../../src/agent/prompt';
import { TOOLS } from '../../src/tools/registry';

const none = { opened: [], unknown: [] };
const ev = (p: Partial<Evidence> = {}): Evidence => ({ ...noEvidence(), ...p });
const text = (s: string, e = ev(), open: { opened: string[]; unknown: string[] } = none) => unprovenClaim(s, e, open, { report: false });
const report = (s: string, e = ev(), open: { opened: string[]; unknown: string[] } = none) => unprovenClaim(s, e, open, { report: true });

describe('claims about closed tabs', () => {
  const real = 'All the tabs I opened have already been closed ✅';
  it('the real case: nothing closed, tabs still open', () => {
    expect(text(real, ev({ tabsListed: true }), { opened: ['repo a', 'repo b'], unknown: [] })).toMatch(/no tool call in this task closed a tab, and 2 tabs are still open.*"repo a", "repo b"/);
  });
  it('is unproven when nothing was checked, proven when a listing shows none open', () => {
    expect(text(real)).toMatch(/or checked which tabs are open/);
    expect(text(real, ev({ tabsListed: true }))).toBeNull();
  });
  it.each(["I've closed the tabs.", 'I have successfully closed 3 tabs.', 'Done! Closed all tabs.', 'The tabs are now closed.', 'I checked the list and closed the tabs.'])('claim: %s', (s) => expect(text(s)).not.toBeNull());
  it.each(['I have not closed any tabs.', 'No tabs were closed.', 'The tabs have not been closed.', 'Should the tabs be closed?', 'I could not close the tabs.', 'The page says "I closed the tab".'])('no claim: %s', (s) => expect(text(s)).toBeNull());
  it('"all" needs none left; a number needs that many', () => {
    expect(report('Closed all the tabs.', ev({ tabsClosed: 1 }), { opened: ['x'], unknown: [] })).toMatch(/1 tab is still open/);
    expect(report('Closed 5 tabs.', ev({ tabsClosed: 2 }))).toMatch(/closed 2 tabs, not 5/);
    expect(report('Closed all 5 tabs and kept yours.', ev({ tabsClosed: 5 }))).toBeNull();
  });
});

describe('claims about files and messages', () => {
  it('needs a tool that had an effect', () => {
    expect(text("I've sent the email to Bob.")).toMatch(/no tool call in this task did this/);
    expect(report('Created the folder "Plans".')).not.toBeNull();
    expect(report('The message has been sent.')).not.toBeNull();
    expect(report('Created the folder "Plans".', ev({ acted: true }))).toBeNull();
  });
  it('leaves facts read from a page alone', () => {
    expect(text('The file was created on May 3 and the message was sent by Ann.')).toBeNull();
    expect(text('Created: 3 files')).toBeNull();
  });
  it('counts only tools that change something, and only when they did', () => {
    const e = noEvidence();
    addEvidence(e, 'scroll', { changed: true });
    addEvidence(e, 'click', { changed: false });
    expect(e.acted).toBe(false);
    addEvidence(e, 'click', { changed: true });
    addEvidence(e, 'tabs_close', { changed: true, closedTabs: 1 });
    expect(e).toMatchObject({ acted: true, tabsClosed: 1, tabsListed: false, tools: { scroll: 1, click: 1, tabs_close: 1 } });
  });
});

it('the prompt carries the rule, in Page Q&A too, and the tab limit', () => {
  for (const canAct of [true, false]) {
    expect(buildSystemPrompt({ tools: TOOLS, vision: false, canAct })).toContain('If a tool result contradicts what you expected, say so and investigate; never report success you did not observe.');
  }
  expect(buildSystemPrompt({ tools: TOOLS, vision: false, canAct: true, maxTabs: 4 })).toContain('You may have 4 tabs open at once');
});

it('only scheduled runs get the answer-only rule', () => {
  const rule = 'Your answer must be ONLY the requested output, with no preamble about what you did.';
  expect(buildSystemPrompt({ tools: TOOLS, vision: false, canAct: true, unattended: true })).toContain(rule);
  expect(buildSystemPrompt({ tools: TOOLS, vision: false, canAct: true })).not.toContain(rule);
});
