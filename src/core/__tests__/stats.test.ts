import { describe, expect, it } from 'vitest';
import { emptyState } from '../model';
import { createFolder, createGroup, setGroupFlag, setTabsStarred } from '../ops';
import {
  ACTIVITY_KEY,
  computeStats,
  dateKey,
  emptyActivity,
  levelFor,
  loadActivity,
  MB_PER_TAB,
  recordActivity,
  type Activity,
} from '../stats';
import { sample, tab } from './fixtures';

// Wednesday 2026-11-25, 15:00 local time.
const NOW = new Date(2026, 10, 25, 15, 0, 0).getTime();
const daysAgo = (n: number) => dateKey(new Date(2026, 10, 25 - n, 12));

function activityWith(days: Record<string, Partial<{ saved: number; restored: number; closed: number }>>): Activity {
  const a = emptyActivity(0);
  for (const [k, v] of Object.entries(days)) {
    a.days[k] = { saved: 0, restored: 0, closed: 0, ...v };
    a.allTime!.saved += v.saved ?? 0;
    a.allTime!.restored += v.restored ?? 0;
  }
  return a;
}

describe('activity', () => {
  it('formats local dates', () => {
    expect(dateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('records per-day counters and all-time totals', async () => {
    await recordActivity('saved', 3, NOW);
    await recordActivity('saved', 2, NOW);
    await recordActivity('restored', 1, NOW);
    await recordActivity('closed', 0, NOW);
    const a = await loadActivity();
    expect(a.days[dateKey(NOW)]).toEqual({ saved: 5, restored: 1, closed: 0 });
    expect(a.allTime).toEqual({ saved: 5, restored: 1, closed: 0 });
    expect(a.firstUse).toBeGreaterThan(0);
  });

  it('prunes days older than 400 days but keeps all-time totals', async () => {
    const old = new Date(2025, 0, 1).getTime();
    await recordActivity('saved', 7, old);
    await recordActivity('saved', 1, NOW);
    const a = await loadActivity();
    expect(Object.keys(a.days)).toEqual([dateKey(NOW)]);
    expect(a.allTime!.saved).toBe(8);
  });

  it('normalises missing or malformed data', async () => {
    expect((await loadActivity(chrome.storage.local, 42)).firstUse).toBe(42);
    await chrome.storage.local.set({ [ACTIVITY_KEY]: { days: { '2026-11-01': { saved: 2 }, junk: {}, '2026-11-02': null } } });
    const a = await loadActivity(chrome.storage.local, 42);
    expect(a.days).toEqual({ '2026-11-01': { saved: 2, restored: 0, closed: 0 } });
    expect(a.allTime!.saved).toBe(2);
  });
});

describe('computeStats', () => {
  it('computes totals and top domains', () => {
    let s = sample();
    s = setGroupFlag(s, ['g1'], 'starred', true);
    s = setGroupFlag(s, ['g2', 'g3'], 'locked', true);
    s = setTabsStarred(s, [s.groups.g4.tabs[0].id], true);
    s = createGroup(s, { id: 'g5', tabs: [tab('https://www.a.com/x', 'x'), tab('not a url', 'y')] });
    const st = computeStats(s, emptyActivity(0), NOW);
    expect(st.totals).toMatchObject({ groups: 5, tabs: 7, folders: 3, starred: 2, starredGroups: 1, starredTabs: 1, locked: 2 });
    expect(st.topDomains[0]).toEqual({ domain: 'a.com', count: 2 });
    expect(st.topDomains.map((d) => d.domain)).not.toContain('');
  });

  it('limits top domains to 10', () => {
    const tabs = Array.from({ length: 15 }, (_, i) => tab(`https://d${i}.com/`, 't'));
    const s = createGroup(emptyState(), { id: 'g', tabs });
    expect(computeStats(s, emptyActivity(0), NOW).topDomains).toHaveLength(10);
  });

  it('builds the 30-day series and the 7 x 4 week grid', () => {
    const a = activityWith({ [daysAgo(0)]: { saved: 4, restored: 1 }, [daysAgo(29)]: { saved: 2 }, [daysAgo(30)]: { saved: 9 } });
    const st = computeStats(emptyState(), a, NOW);
    expect(st.last30Days).toHaveLength(30);
    expect(st.last30Days[29]).toEqual({ date: daysAgo(0), saved: 4, restored: 1, closed: 0 });
    expect(st.last30Days[0]).toMatchObject({ date: daysAgo(29), saved: 2 });
    expect(st.weekGrid).toHaveLength(7);
    expect(st.weekGrid.every((row) => row.length === 4)).toBe(true);
    // NOW is a Wednesday: row 2 (Wed), week 3 (this week) is today; Thursday of this week is in the future.
    expect(st.weekGrid[2][3]).toEqual({ date: daysAgo(0), count: 4 });
    expect(st.weekGrid[3][3].count).toBeNull();
    expect(st.weekGrid[0][0].date).toBe(daysAgo(23)); // Monday three weeks ago
    expect(st.weekGridMax).toBe(4);
  });

  it('computes streaks, memory estimate and level', () => {
    const a = activityWith({
      [daysAgo(1)]: { saved: 30 },
      [daysAgo(2)]: { saved: 30 },
      [daysAgo(3)]: { saved: 30 },
      [daysAgo(10)]: { saved: 5 },
      [daysAgo(11)]: { saved: 5 },
      [daysAgo(12)]: { saved: 5 },
      [daysAgo(13)]: { saved: 5 },
      [daysAgo(14)]: { saved: 5 },
      [daysAgo(15)]: { saved: 5 },
      [daysAgo(16)]: { saved: 5 },
    });
    const st = computeStats(emptyState(), a, NOW);
    // Nothing saved today yet, so the streak ending yesterday still counts.
    expect(st.streak).toEqual({ current: 3, longest: 7 });
    expect(st.memorySaved).toEqual({ megabytes: 125 * MB_PER_TAB, estimate: true, label: 'Estimated memory saved' });
    expect(st.level).toMatchObject({ level: 4, title: 'Tab Collector', current: 125, floor: 100, nextAt: 250 });
    expect(st.achievements.find((x) => x.id === 'streak-7')!.unlocked).toBe(true);
    expect(st.achievements.find((x) => x.id === 'saved-100')!.unlocked).toBe(true);
    expect(st.achievements.find((x) => x.id === 'saved-1000')!.unlocked).toBe(false);
    expect(st.achievements.find((x) => x.id === 'first-restore')!.unlocked).toBe(false);
  });

  it('has a top level and achievement rules', () => {
    expect(levelFor(0)).toMatchObject({ level: 1, progress: 0 });
    expect(levelFor(20000)).toMatchObject({ level: 10, nextAt: null, progress: 1 });
    let s = emptyState();
    for (let i = 0; i < 10; i++) s = createFolder(s, { id: 'f' + i, name: 'F' + i });
    s = createGroup(s, { id: 'g', folderId: 'f0', tabs: [tab()] });
    const st = computeStats(s, activityWith({ [daysAgo(0)]: { saved: 1, restored: 1 } }), NOW);
    const ids = st.achievements.filter((x) => x.unlocked).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['first-save', 'folders-10', 'first-restore', 'inbox-zero']));
    expect(st.achievements.every((x) => x.title && x.description)).toBe(true);
    // Empty library: no inbox zero.
    expect(computeStats(emptyState(), emptyActivity(0), NOW).achievements.find((x) => x.id === 'inbox-zero')!.unlocked).toBe(false);
  });
});
