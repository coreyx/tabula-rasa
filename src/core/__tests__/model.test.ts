import { describe, expect, it } from 'vitest';
import {
  childFolders, countTabs, descendantFolderIds, domainOf, emptyState, findTab, folderCounts, folderDepth, folderPath,
  groupsInFolder, migrate, needsMigration, newId, orderBetween, ordersForInsert, repairState, validateState, SCHEMA_VERSION,
} from '../model';
import { sample } from './fixtures';

describe('ordering', () => {
  it('orderBetween handles open ends', () => {
    expect(orderBetween(undefined, undefined)).toBe(1);
    expect(orderBetween(undefined, 5)).toBe(4);
    expect(orderBetween(5, undefined)).toBe(6);
    expect(orderBetween(1, 2)).toBe(1.5);
  });
  it('ordersForInsert keeps order strictly increasing at any index', () => {
    const base = [1, 2, 3];
    for (let i = 0; i <= base.length; i++) {
      const ins = ordersForInsert(base, i, 3);
      const all = [...base.slice(0, i), ...ins, ...base.slice(i)];
      for (let k = 1; k < all.length; k++) expect(all[k]).toBeGreaterThan(all[k - 1]);
    }
    expect(ordersForInsert([], 0, 2)).toEqual([1, 2]);
  });
});

describe('queries', () => {
  const s = sample();
  it('lists child folders and groups in order', () => {
    expect(childFolders(s, null).map((f) => f.id)).toEqual(['A', 'B']);
    expect(childFolders(s, 'A').map((f) => f.id)).toEqual(['A1']);
    expect(groupsInFolder(s, 'A').map((g) => g.id)).toEqual(['g2', 'g1']); // new groups go on top
  });
  it('walks folder trees', () => {
    expect([...descendantFolderIds(s, 'A')].sort()).toEqual(['A', 'A1']);
    expect(folderPath(s, 'A1').map((f) => f.id)).toEqual(['A', 'A1']);
    expect(folderDepth(s, 'A1')).toBe(1);
    expect(folderPath(s, null)).toEqual([]);
  });
  it('counts', () => {
    expect(countTabs(Object.values(s.groups))).toBe(5);
    expect(folderCounts(s, 'A')).toEqual({ groups: 2, tabs: 3 });
    expect(folderCounts(s, 'B', false)).toEqual({ groups: 1, tabs: 1 });
  });
  it('finds tabs and domains', () => {
    const id = s.groups.g3.tabs[0].id;
    expect(findTab(s, id)?.group.id).toBe('g3');
    expect(findTab(s, 'nope')).toBeUndefined();
    expect(domainOf('https://www.example.com/x')).toBe('example.com');
    expect(domainOf('not a url')).toBe('');
  });
  it('makes unique ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, newId));
    expect(ids.size).toBe(1000);
    expect([...ids][0]).toMatch(/^[0-9a-zA-Z]{12}$/);
  });
});

describe('validation and repair', () => {
  it('accepts a good state and rejects bad ones', () => {
    expect(validateState(sample()).ok).toBe(true);
    expect(validateState(null).ok).toBe(false);
    expect(validateState({ version: 1, folders: [], tags: {}, groups: {} }).ok).toBe(false);
    const bad = sample() as unknown as { groups: Record<string, unknown> };
    bad.groups.g1 = { id: 'g1' };
    expect(validateState(bad).errors).toContain('bad group g1');
  });
  it('repairs dangling parents, cycles and references', () => {
    const s = sample();
    s.folders.B = { ...s.folders.B, parentId: 'gone' };
    s.folders.A = { ...s.folders.A, parentId: 'A1' }; // cycle A -> A1 -> A
    s.groups.g3 = { ...s.groups.g3, folderId: 'gone', tagIds: ['tag-work', 'missing'] };
    const r = repairState(s);
    expect(r.folders.B.parentId).toBeNull();
    expect(folderPath(r, 'A1').length).toBeLessThanOrEqual(2);
    expect(r.groups.g3.folderId).toBeNull();
    expect(r.groups.g3.tagIds).toEqual(['tag-work']);
    expect(r.groups.g1).toBe(s.groups.g1);
  });
});

describe('migrations', () => {
  it('upgrades an unversioned record', () => {
    expect(needsMigration({})).toBe(true);
    expect(needsMigration(emptyState())).toBe(false);
    const m = migrate({ folders: { x: { id: 'x', name: 'X', parentId: null, order: 1, createdAt: 0 } } });
    expect(m.version).toBe(SCHEMA_VERSION);
    expect(m.folders.x.name).toBe('X');
    expect(Object.keys(m.tags).length).toBeGreaterThan(0);
  });
});

describe('normalizeEditedUrl', () => {
  it('keeps full links and adds https:// to bare hosts', async () => {
    const { normalizeEditedUrl } = await import('../model');
    expect(normalizeEditedUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(normalizeEditedUrl('  example.com/page ')).toBe('https://example.com/page');
    expect(normalizeEditedUrl('localhost:3000/x')).toBe('https://localhost:3000/x');
    expect(normalizeEditedUrl('http://intranet/wiki')).toBe('http://intranet/wiki');
    expect(normalizeEditedUrl('mailto:a@example.com')).toBe('mailto:a@example.com');
    expect(normalizeEditedUrl('chrome://newtab/')).toBe('chrome://newtab/');
  });

  it('refuses links that run code, blanks, spaces and bare words', async () => {
    const { normalizeEditedUrl } = await import('../model');
    for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'vbscript:x', '', '   ', 'two words.com', 'notes', 'http://']) {
      expect(normalizeEditedUrl(bad), bad).toBeNull();
    }
  });
});
