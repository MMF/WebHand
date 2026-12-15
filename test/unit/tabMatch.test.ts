import { describe, expect, it } from 'vitest';
import { LOST_MS, rematch, revalidate, type MatchTab, type Registry } from '../../src/agent/tabMatch';
import type { TabRecord } from '../../src/agent/tabRegistry';

const rec = (url: string, o: Partial<TabRecord> = {}): TabRecord => ({ role: 'opened', taskId: 't', task: 'x', grouped: true, url, ...o });
const tab = (id: number, url: string, groupId = 9): MatchTab => ({ id, url, groupId, incognito: false });
const ours = [{ id: 9, title: 'WebHand' }];
/** What a reload or restart does. */
const restart = (reg: Registry, tabs: MatchTab[], groups: { id: number; title?: string }[] = ours) => {
  const v = revalidate(reg, tabs, groups, 'WebHand', 1000);
  return rematch(v, tabs, new Set(v.groups), 1000);
};

describe('tab records after a reload or restart', () => {
  it('extension reload: same ids and URLs stay as they are', () => {
    const tabs = { 1: rec('a', { origin: 3 }), 2: rec('b'), 3: rec('me', { role: 'original' }) };
    const r = restart({ groups: [9], tabs }, [tab(1, 'a'), tab(2, 'b'), tab(3, 'me'), tab(4, 'dragged in')]);
    expect(r.tabs).toEqual(tabs);
    expect(r.lost).toEqual([]);
  });
  it('browser restart: found by URL + group under new ids, with the origin following', () => {
    const r = restart({ groups: [5], tabs: { 1: rec('a', { origin: 2 }), 2: rec('me', { role: 'original' }) } }, [tab(71, 'a'), tab(72, 'me')]);
    expect(r.tabs[71]).toMatchObject({ role: 'opened', origin: 72 });
    expect(r.tabs[72]).toMatchObject({ role: 'original' });
    expect(r.groups).toEqual([9]);
  });
  it('an old id that is another tab now is not trusted, nor is the same URL outside the group', () => {
    expect(restart({ groups: [9], tabs: { 1: rec('a') } }, [tab(1, 'my bank'), tab(2, 'a', -1)]).tabs).toEqual({});
  });
  it("more tabs with that URL than records, or the user's own tab with it: nothing is guessed", () => {
    expect(restart({ groups: [], tabs: { 1: rec('a') } }, [tab(71, 'a'), tab(72, 'a')]).tabs).toEqual({});
    expect(restart({ groups: [], tabs: { 1: rec('a'), 2: rec('a', { role: 'original' }) } }, [tab(71, 'a'), tab(72, 'a')]).tabs).toEqual({});
    expect(Object.keys(restart({ groups: [], tabs: { 1: rec('a'), 2: rec('a') } }, [tab(71, 'a'), tab(72, 'a')]).tabs)).toEqual(['71', '72']);
  });
  it('tabs that come back later are matched, until the records expire', () => {
    const r = restart({ groups: [], tabs: {}, lost: [{ ...rec('a'), id: 1, at: 0 }] }, [], []);
    expect(r.lost).toHaveLength(1);
    expect(rematch(r, [tab(71, 'a')], new Set([9]), 2000).tabs[71]).toBeDefined();
    const late = rematch(r, [tab(71, 'a')], new Set([9]), 1000 + LOST_MS);
    expect(late).toMatchObject({ tabs: {}, lost: [] });
  });
  it("a group with another title is ours only while a tab we know is in it", () => {
    const renamed = [{ id: 9, title: 'Research' }, { id: 8, title: 'Work' }];
    expect(restart({ groups: [9, 8], tabs: { 1: rec('a') } }, [tab(1, 'a'), tab(2, 'b', 8)], renamed).groups).toEqual([9]);
  });
});
