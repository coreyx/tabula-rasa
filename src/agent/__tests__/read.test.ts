/** The agent's read helpers must agree with what the dashboard shows and stay fast on a large library (REQ-3). */
import { describe, expect, it } from 'vitest';
import { emptyState, folderCounts, type Group, type LibraryState } from '../../core/model';
import { createFolder, createGroup, createTag } from '../../core/ops';
import { sample, tab } from '../../core/__tests__/fixtures';
import { computeVisible } from '../../ui/library/visible';
import { getGroups, groupsFor, listGroups, makeCursor, overview, readCursor, search, summarizeGroup, SAMPLE_TABS } from '../read';
import { toolResultSchemas } from '../schemas';

const REV = 'boot1.1';

/** The sample library plus a grandchild folder, a tag, a starred locked group and a group with many tabs. */
function richer(): LibraryState {
  let s = sample();
  s = createFolder(s, { id: 'A1a', name: 'Alpha grandchild', parentId: 'A1', createdAt: 4, color: '#ff0000' });
  s = createTag(s, { id: 'tg', name: 'Reading', color: '#123456' });
  s = createGroup(s, { id: 'g5', title: 'Five', folderId: 'A1', tabs: [tab('https://f.com/x', 'news f')], createdAt: 14 });
  s = createGroup(s, {
    id: 'g6',
    title: 'Six',
    folderId: 'A1a',
    tabs: Array.from({ length: 8 }, (_, i) => tab(`https://six${i}.org/p`, `six ${i}`)),
    createdAt: 15,
  });
  s = { ...s, groups: { ...s.groups, g6: { ...s.groups.g6, starred: true, locked: true, note: 'keep', tagIds: ['tg'] } } };
  return s;
}

/** A generated library of `groups` groups with `perGroup` tabs each, spread over 50 folders in a two-level tree. */
function big(groups = 1000, perGroup = 20): LibraryState {
  const s = emptyState();
  for (let f = 0; f < 50; f++) {
    s.folders['f' + f] = { id: 'f' + f, name: 'Folder ' + f, parentId: f < 10 ? null : 'f' + (f % 10), order: f, createdAt: 1 };
  }
  for (let g = 0; g < groups; g++) {
    const tabs = [];
    for (let t = 0; t < perGroup; t++) {
      tabs.push({ id: `t${g}_${t}`, url: `https://site${t % 97}.example.com/page/${g}/${t}`, title: `Article ${g}-${t} about topic ${(g * t) % 311}` });
    }
    s.groups['g' + g] = { id: 'g' + g, title: 'Group ' + g, folderId: 'f' + (g % 50), order: g, createdAt: g, updatedAt: g, tagIds: [], tabs };
  }
  return s;
}

/** Follows `nextCursor` to the end and returns every group id in the order they came. */
function pageAll(state: LibraryState, params: { folderId?: string | null; includeSubfolders?: boolean }, limit: number): string[] {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 1000; i++) {
    const r = listGroups(state, REV, { ...params, limit, cursor });
    if (!r.ok) throw new Error(r.error.message);
    expect(toolResultSchemas.list_groups.safeParse(r.value).success).toBe(true);
    ids.push(...r.value.groups.map((g) => g.id));
    if (!r.value.nextCursor) return ids;
    cursor = r.value.nextCursor;
  }
  throw new Error('paging never ended');
}

describe('overview', () => {
  it('lists the folder tree in display order with the same counts as the folder pane (AC 3.1)', () => {
    const s = richer();
    const o = overview(s, REV);
    expect(toolResultSchemas.library_overview.safeParse(o).success).toBe(true);
    expect(o.folders.map((f) => [f.id, f.depth, f.parentId])).toEqual([
      ['A', 0, null],
      ['A1', 1, 'A'],
      ['A1a', 2, 'A1'],
      ['B', 0, null],
    ]);
    for (const f of o.folders) expect({ groups: f.groups, tabs: f.tabs }).toEqual(folderCounts(s, f.id, true));
    expect(o.folders.find((f) => f.id === 'A1a')?.color).toBe('#ff0000');
    expect(o.folders.find((f) => f.id === 'A')).not.toHaveProperty('color');
    expect(o.unfiled).toEqual({ groups: 1, tabs: 1 });
    expect(o.totals).toEqual({ folders: 4, groups: 6, tabs: 14 });
    expect(o.tags.map((t) => t.id)).toContain('tg');
    expect(o.revision).toBe(REV);
    expect(JSON.stringify(o)).not.toContain('https://');
  });

  it('handles an empty library', () => {
    const o = overview(emptyState(), REV);
    expect(o.folders).toEqual([]);
    expect(o.unfiled).toEqual({ groups: 0, tabs: 0 });
    expect(o.totals).toEqual({ folders: 0, groups: 0, tabs: 0 });
  });

  it('matches folderCounts on a generated library', () => {
    const s = big(200, 3);
    for (const f of overview(s, REV).folders) expect({ groups: f.groups, tabs: f.tabs }).toEqual(folderCounts(s, f.id, true));
  });
});

describe('summaries and full groups', () => {
  it('summaries carry a small sample of titles and domains, not URLs (AC 3.2)', () => {
    const g = richer().groups.g6;
    const sum = summarizeGroup(g);
    expect(sum.tabCount).toBe(8);
    expect(sum.sample).toHaveLength(SAMPLE_TABS);
    expect(sum.sample[0]).toEqual({ title: 'six 0', domain: 'six0.org' });
    expect(sum).toMatchObject({ starred: true, locked: true, tagIds: ['tg'] });
    expect(JSON.stringify(sum)).not.toContain('https://');
  });

  it('get_groups returns every tab and lists missing ids (AC 3.3)', () => {
    const s = richer();
    const r = getGroups(s, REV, ['g6', 'nope', 'g1']);
    expect(toolResultSchemas.get_groups.safeParse(r).success).toBe(true);
    expect(r.groups.map((g) => g.id)).toEqual(['g6', 'g1']);
    expect(r.groups[0].tabs).toHaveLength(8);
    expect(r.groups[0].note).toBe('keep');
    expect(r.groups[1]).not.toHaveProperty('note');
    expect(r.groups[0].tabs[0]).toEqual({ id: s.groups.g6.tabs[0].id, title: 'six 0', url: 'https://six0.org/p', starred: false, pinned: false });
    expect(r.missing).toEqual(['nope']);
  });
});

describe('list_groups', () => {
  it('pages every group exactly once in the dashboard order (AC 3.2)', () => {
    const s = big(250, 2);
    const all = pageAll(s, {}, 7);
    const shown = computeVisible({ state: s, folder: 'all', query: '', tagFilter: [], groupSort: 'manual', tabSort: 'manual' });
    expect(all).toEqual(shown.order.groups);
    expect(new Set(all).size).toBe(250);
  });

  it("a folder lists its own groups in manual order, like the dashboard's folder view", () => {
    const s = big(250, 2);
    const shown = computeVisible({ state: s, folder: 'f3', query: '', tagFilter: [], groupSort: 'manual', tabSort: 'manual' });
    expect(pageAll(s, { folderId: 'f3' }, 2)).toEqual(shown.order.groups);
  });

  it('can include sub-folders, folder first then sub-folders in tree order', () => {
    const s = richer();
    // New groups go to the top of their folder, so A's manual order is g2 then g1.
    expect(groupsFor(s, 'A', true)!.map((g) => g.id)).toEqual(['g2', 'g1', 'g5', 'g6']);
    expect(groupsFor(s, 'A', false)!.map((g) => g.id)).toEqual(['g2', 'g1']);
    expect(pageAll(s, { folderId: 'A', includeSubfolders: true }, 100)).toEqual(['g2', 'g1', 'g5', 'g6']);
  });

  it('lists Unfiled groups with folderId null', () => {
    const s = richer();
    const shown = computeVisible({ state: s, folder: 'unfiled', query: '', tagFilter: [], groupSort: 'manual', tabSort: 'manual' });
    expect(pageAll(s, { folderId: null }, 100)).toEqual(shown.order.groups);
  });

  it('uses the default page size and gives no cursor on the last page', () => {
    const s = big(150, 1);
    const r = listGroups(s, REV, {});
    expect(r.ok && r.value.groups.length).toBe(100);
    expect(r.ok && r.value.nextCursor).toBeTruthy();
    const small = listGroups(richer(), REV, {});
    expect(small.ok && small.value.nextCursor).toBeNull();
  });

  it('an unknown folder is not-found', () => {
    const r = listGroups(richer(), REV, { folderId: 'nope' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatchObject({ code: 'not-found', detail: { id: 'nope' } });
  });
});

describe('cursors (AC 3.5)', () => {
  it('a cursor from another revision is a conflict', () => {
    const s = big(150, 1);
    const first = listGroups(s, REV, { limit: 10 });
    const cursor = first.ok ? first.value.nextCursor! : '';
    const r = listGroups(s, 'boot1.2', { limit: 10, cursor });
    expect(!r.ok && r.error.code).toBe('conflict');
    expect(!r.ok && r.error.detail).toEqual({ revision: 'boot1.2' });
  });

  it('a cursor from a different list, or one that is not ours, is invalid', () => {
    const s = big(150, 1);
    const first = listGroups(s, REV, { limit: 10 });
    const cursor = first.ok ? first.value.nextCursor! : '';
    expect(listGroups(s, REV, { folderId: 'f1', cursor }).ok).toBe(false);
    const wrongList = search(s, REV, { query: 'article', cursor });
    expect(!wrongList.ok && wrongList.error.code).toBe('invalid');
    for (const bad of ['%%%', 'bm90IGpzb24', makeCursor(REV, 'x', -1).slice(0, 5), btoa('{"r":"a","s":"x","o":1.5}')]) {
      const r = readCursor(bad, REV, 'x');
      expect(!r.ok && r.error.code).toBe('invalid');
    }
    expect(readCursor(makeCursor(REV, 'x', 3), REV, 'x')).toEqual({ ok: true, value: 3 });
  });

  it('survives revisions and queries with any characters', () => {
    const rev = 'bööt/+=.7';
    const r = readCursor(makeCursor(rev, 'search:日本 "x"', 4), rev, 'search:日本 "x"');
    expect(r).toEqual({ ok: true, value: 4 });
  });
});

describe('search_library (AC 3.4)', () => {
  const queries = ['article 12', 'site3.example.com', 'topic 7', '"Group 1"', 'nothing-matches-this'];

  it('returns the same groups, in the same order and with the same tabs, as the dashboard', () => {
    const s = big(300, 5);
    for (const query of queries) {
      const shown = computeVisible({ state: s, folder: 'all', query, tagFilter: [], groupSort: 'manual', tabSort: 'manual' });
      const ids: string[] = [];
      const tabs: Record<string, string[]> = {};
      let cursor: string | undefined;
      let total: number | undefined;
      do {
        const r = search(s, REV, { query, limit: 40, cursor });
        if (!r.ok) throw new Error(r.error.message);
        expect(toolResultSchemas.search_library.safeParse(r.value).success).toBe(true);
        total = r.value.total;
        for (const g of r.value.groups) {
          ids.push(g.id);
          tabs[g.id] = g.matchingTabIds;
        }
        cursor = r.value.nextCursor ?? undefined;
      } while (cursor);
      expect(ids).toEqual(shown.order.groups);
      expect(total).toBe(shown.groups.length);
      for (const v of shown.groups) expect([...tabs[v.group.id]].sort()).toEqual(v.tabs.map((t) => t.id).sort());
    }
  });

  it('a group-level match returns all its tabs; a narrowed match only the matching ones', () => {
    const s = richer();
    const byTitle = search(s, REV, { query: 'Six' });
    expect(byTitle.ok && byTitle.value.groups.find((g) => g.id === 'g6')?.matchingTabIds).toHaveLength(8);
    const byTab = search(s, REV, { query: 'news' });
    expect(byTab.ok && byTab.value.groups.map((g) => [g.id, g.matchingTabIds.length])).toEqual([['g5', 1]]);
  });

  it('a stale search cursor is a conflict', () => {
    const s = big(300, 5);
    const r = search(s, REV, { query: 'article', limit: 5 });
    const cursor = r.ok ? r.value.nextCursor! : '';
    const next = search(s, 'boot2.1', { query: 'article', cursor });
    expect(!next.ok && next.error.code).toBe('conflict');
  });
});

describe('speed on a 20,000-tab library (AC 3.5)', () => {
  const s = big(1000, 20);
  /** Runs `fn` once to warm up, then times one more run. */
  const time = (fn: () => unknown) => {
    fn();
    const t = performance.now();
    fn();
    return performance.now() - t;
  };

  it('overview finishes within 500 ms', () => {
    expect(time(() => overview(s, REV))).toBeLessThan(500);
  });

  it('a 200-group page finishes within 500 ms', () => {
    expect(time(() => listGroups(s, REV, { limit: 200 }))).toBeLessThan(500);
    expect(time(() => listGroups(s, REV, { folderId: 'f1', includeSubfolders: true, limit: 200 }))).toBeLessThan(500);
  });

  it('search finishes within 500 ms', () => {
    expect(time(() => search(s, REV, { query: 'topic 42', limit: 200 }))).toBeLessThan(500);
  });

  it('counts every tab', () => {
    const groups: Group[] = Object.values(s.groups);
    expect(overview(s, REV).totals.tabs).toBe(groups.length * 20);
  });
});
