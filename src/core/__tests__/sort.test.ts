import { describe, expect, it } from 'vitest';
import type { Group, SavedTab } from '../model';
import { formatGroupDate, sortGroups, sortTabs } from '../sort';

const g = (id: string, title: string, order: number, createdAt: number, tabs = 1): Group => ({
  id,
  title,
  folderId: null,
  order,
  createdAt,
  updatedAt: createdAt,
  tagIds: [],
  tabs: Array.from({ length: tabs }, (_, i) => ({ id: `${id}-${i}`, url: `https://${id}.com/${i}`, title: `${id} ${i}` })),
});

const groups = [g('a', 'Item 10', 3, 100, 2), g('b', 'item 2', 1, 300, 5), g('c', 'Éclair', 2, 200, 1), g('d', '', 4, 50, 5)];
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('sortGroups', () => {
  it('manual uses the stored order', () => expect(ids(sortGroups(groups, 'manual'))).toEqual(['b', 'c', 'a', 'd']));
  it('newest and oldest use createdAt', () => {
    expect(ids(sortGroups(groups, 'newest'))).toEqual(['b', 'c', 'a', 'd']);
    expect(ids(sortGroups(groups, 'oldest'))).toEqual(['d', 'a', 'c', 'b']);
  });
  it('title is numeric, case and accent insensitive, untitled last', () => {
    expect(ids(sortGroups(groups, 'title'))).toEqual(['c', 'b', 'a', 'd']);
    const twins = [g('x', 'Same', 1, 1), g('y', 'same', 2, 2), g('z', '', 3, 3), g('w', '', 4, 4)];
    expect(ids(sortGroups(twins, 'title'))).toEqual(['y', 'x', 'w', 'z']);
  });
  it('count sorts by tab count desc, newest first on ties', () => {
    expect(ids(sortGroups(groups, 'count'))).toEqual(['b', 'd', 'a', 'c']);
  });
  it('never mutates and falls back to manual for unknown sorts', () => {
    const copy = [...groups];
    const out = sortGroups(groups, 'title');
    expect(groups).toEqual(copy);
    expect(out).not.toBe(groups);
    expect(ids(sortGroups(groups, 'bogus' as never))).toEqual(['b', 'c', 'a', 'd']);
    const ties = [g('p', '', 1, 1), g('q', '', 1, 2)];
    expect(ids(sortGroups(ties, 'manual'))).toEqual(['q', 'p']);
    expect(ids(sortGroups(ties, 'newest'))).toEqual(['q', 'p']);
    expect(ids(sortGroups([g('p', '', 2, 1), g('q', '', 1, 1)], 'oldest'))).toEqual(['q', 'p']);
  });
});

describe('sortTabs', () => {
  const tabs: SavedTab[] = [
    { id: '1', url: 'https://www.zeta.com/b', title: 'beta' },
    { id: '2', url: 'https://alpha.org/x', title: 'Zulu' },
    { id: '3', url: 'https://zeta.com/a', title: 'Alpha' },
    { id: '4', url: 'not a url', title: '' },
  ];
  it('manual keeps array order (copy)', () => {
    const out = sortTabs(tabs, 'manual');
    expect(ids(out)).toEqual(['1', '2', '3', '4']);
    expect(out).not.toBe(tabs);
  });
  it('title sorts case-insensitively, falling back to the URL', () => {
    expect(ids(sortTabs(tabs, 'title'))).toEqual(['3', '1', '4', '2']);
  });
  it('domain sorts by domain (www ignored) then title', () => {
    expect(ids(sortTabs(tabs, 'domain'))).toEqual(['2', '4', '3', '1']);
  });
});

describe('formatGroupDate', () => {
  // ICU versions differ on the space before AM/PM (U+202F vs a plain space).
  const fmt = (...args: Parameters<typeof formatGroupDate>) => formatGroupDate(...args).replace(/[\u202f\u00a0]/g, ' ');
  const now = new Date(2026, 8, 27, 15, 0).getTime();
  it('says Today and Yesterday', () => {
    expect(fmt(new Date(2026, 8, 27, 10, 30).getTime(), now, 'en-GB')).toBe('Today, 10:30');
    expect(fmt(new Date(2026, 8, 26, 10, 30).getTime(), now, 'en-GB')).toBe('Yesterday, 10:30');
    expect(fmt(new Date(2026, 8, 26, 23, 59).getTime(), new Date(2026, 8, 27, 0, 1).getTime(), 'en-GB')).toBe('Yesterday, 23:59');
  });
  it('shows month and day, adding the year outside the current year', () => {
    expect(fmt(new Date(2026, 8, 25, 10, 30).getTime(), now, 'en-US')).toBe('Sep 25, 10:30 AM');
    expect(fmt(new Date(2025, 8, 26, 10, 30).getTime(), now, 'en-US')).toBe('Sep 26, 2025, 10:30 AM');
    expect(fmt(new Date(2026, 0, 1, 9, 5).getTime(), new Date(2026, 0, 2, 9, 0).getTime(), 'en-GB')).toBe('Yesterday, 9:05');
    expect(fmt(new Date(2025, 11, 31, 9, 5).getTime(), new Date(2026, 0, 1, 9, 0).getTime(), 'en-GB')).toBe('Yesterday, 9:05');
  });
  it('accepts translated labels and defaults now to the current time', () => {
    expect(fmt(new Date(2026, 8, 27, 10, 30).getTime(), now, 'de-DE', { today: 'Heute', yesterday: 'Gestern' })).toBe('Heute, 10:30');
    expect(formatGroupDate(Date.now())).toMatch(/^Today, /);
  });
});
