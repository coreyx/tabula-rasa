import { beforeEach, describe, expect, it } from 'vitest';
import { childFolders, groupsInFolder, type LibraryState } from '../../core/model';
import { createGroup, setGroupFlag } from '../../core/ops';
import { sample, tab } from '../../core/__tests__/fixtures';
import { applyBatch, type BatchSuccess } from '../batch';
import type { Operation } from '../schemas';

let seq = 0;
const ctx = { newId: () => 'new' + ++seq, now: 1000 };

beforeEach(() => {
  seq = 0;
});

function ok(state: LibraryState, ops: Operation[]): BatchSuccess {
  const r = applyBatch(state, ops, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r;
}

/** Sample library where g2 is locked. */
function withLock(): LibraryState {
  return setGroupFlag(sample(), ['g2'], 'locked', true);
}

const tabIdsOf = (s: LibraryState, groupId: string) => s.groups[groupId].tabs.map((t) => t.id);

describe('applyBatch', () => {
  it('builds a nested tree by temporary reference and moves groups into it (AC 4.1)', () => {
    const s = sample();
    const r = ok(s, [
      { op: 'createFolder', ref: 'research', name: 'Research' },
      { op: 'createFolder', ref: 'papers', name: 'Papers', parentId: { ref: 'research' } },
      { op: 'moveGroups', groupIds: ['g1', 'g3', 'g4'], folderId: { ref: 'papers' } },
    ]);
    const research = r.created.research;
    const papers = r.created.papers;
    expect(r.state.folders[research]).toMatchObject({ name: 'Research', parentId: null });
    expect(r.state.folders[papers]).toMatchObject({ name: 'Papers', parentId: research });
    expect(groupsInFolder(r.state, papers).map((g) => g.id)).toEqual(['g1', 'g3', 'g4']);
    expect(r.counts).toEqual({ foldersCreated: 2, groupsMoved: 3 });
    expect(r.changed).toBe(true);
    // The input is never mutated.
    expect(s.groups.g1.folderId).toBe('A');
    expect(s.folders[research]).toBeUndefined();
  });

  it('changes nothing and names the operation and id when one id is unknown (AC 4.2)', () => {
    const s = sample();
    const before = JSON.stringify(s);
    const r = applyBatch(
      s,
      [
        { op: 'renameGroup', groupId: 'g1', title: 'x' },
        { op: 'createFolder', name: 'New' },
        { op: 'renameFolder', folderId: 'A', name: 'y' },
        { op: 'moveGroups', groupIds: ['g2'], folderId: 'B' },
        { op: 'deleteGroups', groupIds: ['g3', 'nope'] },
      ],
      ctx,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('not-found');
    expect(r.error.detail).toEqual({ operation: 5, id: 'nope' });
    expect(r.error.message).toMatch(/^Operation 5: .*nope.*Nothing was changed\.$/);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('reports counts for a valid batch without needing storage (AC 4.3)', () => {
    const r = ok(sample(), [
      { op: 'createGroup', title: 'Docs', tabs: [{ url: 'example.com/a', title: 'A' }, { url: 'https://b.example', title: '' }] },
      { op: 'deleteGroups', groupIds: ['g4'] },
      { op: 'mergeGroups', targetId: 'g1', sourceIds: ['g2'] },
      { op: 'createTag', ref: 't', name: 'Later', color: '#123456' },
      { op: 'setGroupTags', groupId: 'g1', tagIds: [{ ref: 't' }, 'tag-work'] },
    ]);
    expect(r.counts).toEqual({ groupsCreated: 1, groupsDeleted: 1, groupsMerged: 1, tagsChanged: 1 });
    const docs = Object.values(r.state.groups).find((g) => g.title === 'Docs')!;
    expect(docs.tabs.map((t) => [t.url, t.title])).toEqual([
      ['https://example.com/a', 'A'],
      ['https://b.example/', 'https://b.example/'],
    ]);
    expect(r.state.groups.g1.tagIds).toEqual([r.created.t, 'tag-work']);
  });

  describe('locked groups (AC 4.5)', () => {
    it('keeps a locked group asked to be deleted and reports it', () => {
      const r = ok(withLock(), [{ op: 'deleteGroups', groupIds: ['g1', 'g2'] }]);
      expect(r.state.groups.g1).toBeUndefined();
      expect(r.state.groups.g2).toBeDefined();
      expect(r.skipped).toEqual([{ op: 1, id: 'g2', reason: 'locked' }]);
      expect(r.counts).toEqual({ groupsDeleted: 1 });
    });

    it('keeps a locked group inside a deleted folder', () => {
      const r = ok(withLock(), [{ op: 'deleteFolder', folderId: 'A', mode: 'delete' }]);
      expect(r.state.folders.A).toBeUndefined();
      expect(r.state.folders.A1).toBeUndefined();
      expect(r.state.groups.g1).toBeUndefined();
      expect(r.state.groups.g2).toMatchObject({ folderId: null, locked: true });
      expect(r.skipped).toEqual([{ op: 1, id: 'g2', reason: 'locked' }]);
      expect(r.counts).toEqual({ foldersDeleted: 2, groupsDeleted: 1 });
    });

    it('does not merge away a locked source', () => {
      const r = ok(withLock(), [{ op: 'mergeGroups', targetId: 'g1', sourceIds: ['g2', 'g3'] }]);
      expect(r.state.groups.g2).toBeDefined();
      expect(r.state.groups.g3).toBeUndefined();
      expect(r.skipped).toEqual([{ op: 1, id: 'g2', reason: 'locked' }]);
    });

    it('keeps tabs in a locked group asked to be deleted', () => {
      const s = withLock();
      const locked = tabIdsOf(s, 'g2')[0];
      const free = tabIdsOf(s, 'g1')[0];
      const r = ok(s, [{ op: 'deleteTabs', tabIds: [locked, free] }]);
      expect(tabIdsOf(r.state, 'g2')).toEqual([locked]);
      expect(tabIdsOf(r.state, 'g1')).not.toContain(free);
      expect(r.skipped).toEqual([{ op: 1, id: locked, reason: 'locked' }]);
      expect(r.counts).toEqual({ tabsDeleted: 1 });
    });

    it('reports an op that only met locked items as locked, not unchanged', () => {
      const r = ok(withLock(), [{ op: 'deleteGroups', groupIds: ['g2'] }]);
      expect(r.changed).toBe(false);
      expect(r.skipped).toEqual([{ op: 1, id: 'g2', reason: 'locked' }]);
    });

    it('refuses an unlock even if it gets past the schema', () => {
      const unlock = { op: 'setGroupFlags', groupIds: ['g2'], locked: false } as unknown as Operation;
      const r = applyBatch(withLock(), [unlock], ctx);
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid', detail: { operation: 1 } } });
    });

    it('lets an agent lock a group', () => {
      const r = ok(sample(), [{ op: 'setGroupFlags', groupIds: ['g1'], locked: true, starred: true, collapsed: true }]);
      expect(r.state.groups.g1).toMatchObject({ locked: true, starred: true, collapsed: true });
    });
  });

  describe('temporary references', () => {
    it('refuses a reference used before the operation that creates it', () => {
      const r = applyBatch(sample(), [{ op: 'moveGroups', groupIds: ['g1'], folderId: { ref: 'x' } }, { op: 'createFolder', ref: 'x', name: 'X' }], ctx);
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid', detail: { operation: 1, id: 'x' } } });
    });

    it('refuses a reference nothing creates', () => {
      const r = applyBatch(sample(), [{ op: 'renameGroup', groupId: { ref: 'ghost' }, title: 'x' }], ctx);
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid', detail: { operation: 1 } } });
    });

    it('refuses a reference created twice', () => {
      const r = applyBatch(sample(), [{ op: 'createFolder', ref: 'x', name: 'X' }, { op: 'createTag', ref: 'x', name: 'Y', color: '#000000' }], ctx);
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid', detail: { operation: 2 } } });
    });

    it('lets a later operation use a group made from tabs', () => {
      const s = sample();
      const [a, b] = tabIdsOf(s, 'g1');
      const r = ok(s, [
        { op: 'newGroupFromTabs', ref: 'n', tabIds: [a], title: ' Picked ', folderId: 'B', index: 0 },
        { op: 'moveTabs', tabIds: [b], groupId: { ref: 'n' }, index: 0 },
      ]);
      const n = r.state.groups[r.created.n];
      expect(n).toMatchObject({ title: 'Picked', folderId: 'B' });
      expect(n.tabs.map((t) => t.id)).toEqual([b, a]);
      expect(r.state.groups.g1).toBeUndefined();
      expect(r.counts).toEqual({ groupsCreated: 1, tabsMoved: 2 });
    });
  });

  describe('each operation', () => {
    it('handles folder operations', () => {
      const r = ok(sample(), [
        { op: 'createFolder', ref: 'c', name: 'C', parentId: null, index: 0, color: 'red' },
        { op: 'renameFolder', folderId: 'B', name: 'Bravo' },
        { op: 'setFolderColor', folderId: 'B', color: '#00ff00' },
        { op: 'setFolderColor', folderId: { ref: 'c' }, color: null },
        { op: 'moveFolder', folderId: 'A1', parentId: 'B', index: 0 },
        { op: 'deleteFolder', folderId: 'A', mode: 'keep' },
      ]);
      expect(r.state.folders.B).toMatchObject({ name: 'Bravo', color: '#00ff00' });
      expect(r.state.folders[r.created.c].color).toBeUndefined();
      expect(childFolders(r.state, 'B').map((f) => f.id)).toEqual(['A1']);
      expect(r.state.groups.g1.folderId).toBeNull();
      expect(r.counts).toEqual({ foldersCreated: 1, foldersRenamed: 1, foldersMoved: 1, foldersDeleted: 1 });
    });

    it('refuses to move a folder into its own sub-folder', () => {
      const r = applyBatch(sample(), [{ op: 'moveFolder', folderId: 'A', parentId: 'A1' }], ctx);
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid', detail: { operation: 1 } } });
    });

    it('handles group operations', () => {
      const r = ok(sample(), [
        { op: 'renameGroup', groupId: 'g1', title: 'Uno' },
        { op: 'setGroupNote', groupId: 'g1', note: 'read later' },
        { op: 'setGroupFlags', groupIds: ['g1'], starred: false },
        { op: 'moveGroups', groupIds: ['g4'], folderId: null, index: 0 },
        { op: 'createGroup', title: 'Top', folderId: 'B', index: 5, tabs: [{ url: 'https://x.example', title: 'x' }] },
      ]);
      expect(r.state.groups.g1).toMatchObject({ title: 'Uno', note: 'read later' });
      expect(r.counts).toEqual({ groupsRenamed: 1, groupsMoved: 1, groupsCreated: 1 });
      // Unstarring a group that isn't starred changes nothing.
      expect(r.skipped).toEqual([{ op: 3, id: 'g1', reason: 'unchanged' }]);
    });

    it('handles tab operations', () => {
      const s = sample();
      const [a, b] = tabIdsOf(s, 'g1');
      const c = tabIdsOf(s, 'g2')[0];
      const r = ok(s, [
        { op: 'updateTab', tabId: a, title: 'Renamed', starred: true },
        { op: 'moveTabs', tabIds: [c], groupId: 'g1' },
        { op: 'deleteTabs', tabIds: [b] },
      ]);
      expect(r.state.groups.g1.tabs.map((t) => t.id)).toEqual([a, c]);
      expect(r.state.groups.g1.tabs[0]).toMatchObject({ title: 'Renamed', starred: true });
      // g2 lost its only tab to the move and is gone, as in the dashboard.
      expect(r.state.groups.g2).toBeUndefined();
      expect(r.counts).toEqual({ tabsMoved: 1, tabsDeleted: 1 });
    });

    it('counts a group deleted along with its last tab', () => {
      const s = sample();
      const r = ok(s, [{ op: 'deleteTabs', tabIds: tabIdsOf(s, 'g4') }]);
      expect(r.counts).toEqual({ tabsDeleted: 1, groupsDeleted: 1 });
    });

    it('handles tag operations', () => {
      const r = ok(sample(), [
        { op: 'createTag', ref: 't', name: 'Later', color: '#111111' },
        { op: 'updateTag', tagId: { ref: 't' }, name: 'Soon', color: '#222222' },
        { op: 'deleteTag', tagId: 'tag-work' },
      ]);
      expect(r.state.tags[r.created.t]).toMatchObject({ name: 'Soon', color: '#222222' });
      expect(r.state.tags['tag-work']).toBeUndefined();
      expect(r.counts).toEqual({ tagsChanged: 3 });
    });

    it('refuses unknown folders, tags and tabs', () => {
      expect(applyBatch(sample(), [{ op: 'renameFolder', folderId: 'zz', name: 'x' }], ctx)).toMatchObject({ ok: false, error: { code: 'not-found', detail: { id: 'zz' } } });
      expect(applyBatch(sample(), [{ op: 'deleteTag', tagId: 'zz' }], ctx)).toMatchObject({ ok: false, error: { code: 'not-found' } });
      expect(applyBatch(sample(), [{ op: 'deleteTabs', tabIds: ['zz'] }], ctx)).toMatchObject({ ok: false, error: { code: 'not-found', detail: { id: 'zz' } } });
      expect(applyBatch(sample(), [{ op: 'createGroup', title: 'x', folderId: 'zz', tabs: [{ url: 'https://a.example', title: 'a' }] }], ctx)).toMatchObject({
        ok: false,
        error: { code: 'not-found' },
      });
    });

    it('refuses links that cannot be opened safely', () => {
      const r = applyBatch(sample(), [{ op: 'createGroup', title: 'x', tabs: [{ url: 'https://ok.example', title: 'a' }, { url: 'javascript:alert(1)', title: 'b' }] }], ctx);
      expect(r).toMatchObject({ ok: false, error: { code: 'invalid', detail: { operation: 1 } } });
      if (!r.ok) expect(r.error.message).toContain('Tab 2');
    });

    it('names the item each no-op operation was about', () => {
      const s = sample();
      const [a] = tabIdsOf(s, 'g1');
      const r = ok(s, [
        { op: 'renameFolder', folderId: 'A', name: 'Alpha' },
        { op: 'setGroupNote', groupId: 'g1', note: '' },
        { op: 'mergeGroups', targetId: 'g1', sourceIds: ['g1'] },
        { op: 'moveTabs', tabIds: [a], groupId: 'g1', index: 0 },
        { op: 'createTag', ref: 't', name: 'T', color: '#000000' },
        { op: 'deleteTag', tagId: { ref: 't' } },
      ]);
      expect(r.skipped.map((x) => [x.op, x.id])).toEqual([
        [1, 'A'],
        [2, 'g1'],
        [3, 'g1'],
      ]);
    });

    it('reports an unchanged batch as not changed', () => {
      const s = createGroup(sample(), { id: 'g5', title: 'Five', tabs: [tab()] });
      const r = ok(s, [{ op: 'renameGroup', groupId: 'g5', title: 'Five' }]);
      expect(r.changed).toBe(false);
      expect(r.state).toBe(s);
      expect(r.skipped).toEqual([{ op: 1, id: 'g5', reason: 'unchanged' }]);
    });
  });
});
