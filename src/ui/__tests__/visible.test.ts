import { describe, expect, it } from 'vitest';
import { canReorder, computeVisible, type VisibleInput } from '../library/visible';
import { sampleState } from './fixture';

const base: VisibleInput = { state: sampleState(), folder: 'all', query: '', tagFilter: [], groupSort: 'manual', tabSort: 'manual' };
const ids = (i: Partial<VisibleInput>) => computeVisible({ ...base, ...i }).groups.map((g) => g.group.id);

describe('computeVisible', () => {
  it('shows every group, newest first, in the All view', () => {
    expect(ids({})).toEqual(['g5', 'g4', 'g3', 'g2', 'g1']);
  });
  it('shows only a folder’s own groups, in manual order', () => {
    expect(ids({ folder: 'work' })).toEqual(['g1', 'g2']);
  });
  it('covers subfolders while searching a folder', () => {
    const r = computeVisible({ ...base, folder: 'work', query: 'gamma' });
    expect(r.groups.map((g) => g.group.id)).toEqual(['g3']);
    expect(r.includesSubfolders).toBe(true);
  });
  it('shows unfiled groups', () => {
    expect(ids({ folder: 'unfiled' })).toEqual(['g5']);
  });
  it('shows starred groups and groups holding starred tabs, narrowing to the starred tabs', () => {
    const r = computeVisible({ ...base, folder: 'starred' });
    expect(r.groups.map((g) => g.group.id).sort()).toEqual(['g3', 'g5']);
    const g3 = r.groups.find((g) => g.group.id === 'g3')!;
    expect(g3.tabs.map((x) => x.id)).toEqual(['c1']);
  });
  it('narrows tabs to search matches and counts them', () => {
    const r = computeVisible({ ...base, query: 'a2' });
    expect(r.groups.map((g) => g.group.id)).toEqual(['g1']);
    expect(r.groups[0].tabs.map((x) => x.id)).toEqual(['a2']);
    expect(r.groups[0].narrowed).toBe(true);
    expect(r.tabCount).toBe(1);
  });
  it('lists tab ids in display order for shift-click ranges', () => {
    expect(computeVisible({ ...base, folder: 'work' }).order.tabs).toEqual(['a1', 'a2', 'b1']);
  });
  it('sorts by title when asked', () => {
    expect(ids({ groupSort: 'title' })).toEqual(['g1', 'g2', 'g4', 'g5', 'g3']);
  });
});

describe('canReorder', () => {
  it('allows manual reordering only inside a folder, unsorted and unsearched', () => {
    expect(canReorder('work', 'manual', '')).toBe(true);
    expect(canReorder('unfiled', 'manual', '')).toBe(true);
    expect(canReorder('all', 'manual', '')).toBe(false);
    expect(canReorder('work', 'title', '')).toBe(false);
    expect(canReorder('work', 'manual', 'x')).toBe(false);
  });
});
