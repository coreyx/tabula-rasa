import { describe, expect, it } from 'vitest';
import { groupsInFolder, childFolders } from '../../core/model';
import { folderRows, projectFolder, resolveDrop, FOLDER_INDENT, type DropAction } from '../dnd/resolve';
import { createFolder, setFolderCollapsed } from '../../core/ops';
import { sampleState } from './fixture';

const s = sampleState();
const apply = (a: DropAction) => {
  expect(a?.kind).toBe('apply');
  return (a as Extract<DropAction, { kind: 'apply' }>).fn(s);
};

describe('resolveDrop: folders', () => {
  it('nests a folder inside another', () => {
    const next = apply(resolveDrop({ type: 'folder', id: 'home' }, { type: 'folder', id: 'work' }, 'inside', s));
    expect(next.folders.home.parentId).toBe('work');
  });
  it('reorders folders before and after siblings', () => {
    const next = apply(resolveDrop({ type: 'folder', id: 'home' }, { type: 'folder', id: 'work' }, 'before', s));
    expect(childFolders(next, null).map((f) => f.id)).toEqual(['home', 'work']);
  });
  it('refuses to put a folder inside its own subfolder', () => {
    const a = resolveDrop({ type: 'folder', id: 'work' }, { type: 'folder', id: 'sub' }, 'inside', s);
    expect(a?.kind).toBe('refuse');
  });
  it('ignores a drop on itself or where it already is', () => {
    expect(resolveDrop({ type: 'folder', id: 'work' }, { type: 'folder', id: 'work' }, 'inside', s)).toBeNull();
    expect(resolveDrop({ type: 'folder', id: 'work' }, { type: 'folder', id: 'home' }, 'before', s)).toBeNull();
  });
  it('moves a subfolder to the top level on the root zone', () => {
    const next = apply(resolveDrop({ type: 'folder', id: 'sub' }, { type: 'folderRoot' }, 'inside', s));
    expect(next.folders.sub.parentId).toBeNull();
  });
});

describe('folder depth projection', () => {
  // Tree: Work (depth 0) > Sub (depth 1), Home (depth 0).
  const I = FOLDER_INDENT;
  const drop = (id: string, target: string, position: 'before' | 'after', dx: number, state = s) =>
    resolveDrop({ type: 'folder', id }, { type: 'folder', id: target }, position, state, undefined, dx);

  it('lists the visible tree in order with depths', () => {
    expect(folderRows(s)).toEqual([
      { id: 'work', parentId: null, depth: 0 },
      { id: 'sub', parentId: 'work', depth: 1 },
      { id: 'home', parentId: null, depth: 0 },
    ]);
  });
  it('nests one level deeper for each indent moved right', () => {
    expect(projectFolder(s, 'home', 'sub', 'after', I)).toEqual({ parentId: 'work', index: 1, depth: 1 });
    expect(projectFolder(s, 'home', 'sub', 'after', 2 * I)).toEqual({ parentId: 'sub', index: 0, depth: 2 });
    const next = apply(drop('home', 'sub', 'after', 2 * I));
    expect(next.folders.home.parentId).toBe('sub');
  });
  it('un-nests when moved left', () => {
    const next = apply(drop('sub', 'home', 'after', -I));
    expect(next.folders.sub.parentId).toBeNull();
    expect(childFolders(next, null).map((f) => f.id)).toEqual(['work', 'home', 'sub']);
  });
  it('clamps depth to what the gap allows', () => {
    // Nothing above the first row, so it can only be top level however far right it moves.
    expect(projectFolder(s, 'home', 'work', 'before', 10 * I)).toEqual({ parentId: null, index: 0, depth: 0 });
    // Right after an expanded Work, the row below is Sub at depth 1, so Home can't go shallower than 1.
    expect(projectFolder(s, 'home', 'work', 'after', -5 * I)).toEqual({ parentId: 'work', index: 0, depth: 1 });
    // Half an indent rounds to the nearer level.
    expect(projectFolder(s, 'home', 'sub', 'after', I / 2 - 1)?.depth).toBe(0);
    expect(projectFolder(s, 'home', 'sub', 'after', I / 2 + 1)?.depth).toBe(1);
  });
  it('treats the drop as a no-op when the folder would land where it is', () => {
    expect(drop('home', 'sub', 'after', 0)).toBeNull();
  });
  it('nests into a collapsed folder from the row below it', () => {
    const collapsed = setFolderCollapsed(s, 'work', true);
    expect(folderRows(collapsed).map((r) => r.id)).toEqual(['work', 'home']);
    expect(projectFolder(collapsed, 'home', 'work', 'after', I)).toEqual({ parentId: 'work', index: 0, depth: 1 });
  });
  it('still refuses to move a folder under its own subfolder', () => {
    expect(projectFolder(s, 'work', 'sub', 'after', I)).toBeNull();
    expect(drop('work', 'sub', 'after', I)?.kind).toBe('refuse');
  });
  it('does not switch the group sort, since only folders move', () => {
    const a = drop('sub', 'home', 'after', -I);
    expect(a?.kind === 'apply' && a.reorders).toBe(false);
  });
});

describe('folder depth projection: a drop line takes the level of its gap', () => {
  const I = FOLDER_INDENT;
  // Work (depth 0) > Sub (depth 1), Home (depth 0), Misc (depth 0).
  const three = createFolder(s, { id: 'misc', name: 'Misc' });
  // Work (depth 0) > Sub, Sub2 (depth 1), Home (depth 0), Misc (depth 0).
  const twoSubs = createFolder(three, { id: 'sub2', name: 'Sub2', parentId: 'work' });
  const drop = (state: typeof s, id: string, target: string, position: 'before' | 'after', dx: number) =>
    resolveDrop({ type: 'folder', id }, { type: 'folder', id: target }, position, state, undefined, dx);

  it('puts a sub-folder at the top level on the line between two top-level folders', () => {
    const top = { parentId: null, index: 2, depth: 0 };
    expect(projectFolder(three, 'sub', 'home', 'after', 0)).toEqual(top);
    expect(projectFolder(three, 'sub', 'misc', 'before', 0)).toEqual(top);
    const a = drop(three, 'sub', 'home', 'after', 0);
    expect(a?.kind).toBe('apply');
    const next = (a as Extract<DropAction, { kind: 'apply' }>).fn(three);
    expect(next.folders.sub.parentId).toBeNull();
    expect(childFolders(next, null).map((f) => f.id)).toEqual(['work', 'home', 'sub', 'misc']);
  });
  it('puts a sub-folder at the top level below the last top-level folder', () => {
    expect(projectFolder(three, 'sub', 'misc', 'after', 0)).toEqual({ parentId: null, index: 3, depth: 0 });
  });
  it('puts a folder in a sub-folder list on the line between two of its sub-folders', () => {
    expect(projectFolder(twoSubs, 'misc', 'sub', 'after', 0)).toEqual({ parentId: 'work', index: 1, depth: 1 });
    expect(projectFolder(twoSubs, 'misc', 'sub2', 'before', 0)).toEqual({ parentId: 'work', index: 1, depth: 1 });
  });
  it('puts a folder at the end of a sub-folder list on the line right after its last sub-folder', () => {
    expect(projectFolder(twoSubs, 'misc', 'sub2', 'after', 0)).toEqual({ parentId: 'work', index: 2, depth: 1 });
    expect(projectFolder(twoSubs, 'misc', 'home', 'before', 0)).toEqual({ parentId: 'work', index: 2, depth: 1 });
  });
  it('makes a folder the first sub-folder on the line between a folder and its first sub-folder', () => {
    expect(projectFolder(twoSubs, 'misc', 'work', 'after', 0)).toEqual({ parentId: 'work', index: 0, depth: 1 });
  });
  it('nests or un-nests one level from the gap for each indent moved sideways', () => {
    expect(projectFolder(three, 'sub', 'home', 'after', I)).toEqual({ parentId: 'home', index: 0, depth: 1 });
    expect(projectFolder(twoSubs, 'misc', 'sub2', 'after', -I)).toEqual({ parentId: null, index: 1, depth: 0 });
  });
  it('leaves a folder where it is when dropped back on its own spot', () => {
    // Sub is Work's only child, so its own spot is the line between the top-level folders Work and Home.
    expect(drop(three, 'sub', 'work', 'after', 0)).toBeNull();
    expect(drop(three, 'sub', 'home', 'before', 0)).toBeNull();
    // Home's own spot is right after Work's sub-folder list.
    expect(drop(twoSubs, 'home', 'sub2', 'after', 0)).toBeNull();
    expect(drop(twoSubs, 'home', 'misc', 'before', 0)).toBeNull();
  });
});

describe('resolveDrop: groups', () => {
  it('moves groups into a folder from the sidebar', () => {
    const next = apply(resolveDrop({ type: 'group', id: 'g4', ids: ['g4'] }, { type: 'folder', id: 'work' }, 'inside', s));
    expect(next.groups.g4.folderId).toBe('work');
  });
  it('moves every selected group together', () => {
    const next = apply(resolveDrop({ type: 'group', id: 'g4', ids: ['g4', 'g5'] }, { type: 'folder', id: 'sub' }, 'inside', s));
    expect([next.groups.g4.folderId, next.groups.g5.folderId]).toEqual(['sub', 'sub']);
  });
  it('reorders within a folder and marks the drop as a reorder', () => {
    const a = resolveDrop({ type: 'group', id: 'g2', ids: ['g2'] }, { type: 'group', id: 'g1' }, 'after', s);
    expect(a && a.kind === 'apply' && a.reorders).toBe(true);
    expect(groupsInFolder(apply(a), 'work').map((g) => g.id)).toEqual(['g1', 'g2']);
  });
  it('merges when dropped onto the middle of a group', () => {
    const next = apply(resolveDrop({ type: 'group', id: 'g2', ids: ['g2'] }, { type: 'group', id: 'g1' }, 'inside', s));
    expect(next.groups.g2).toBeUndefined();
    expect(next.groups.g1.tabs.map((x) => x.id)).toContain('b1');
  });
  it('unfiles a group on the Unfiled row', () => {
    const next = apply(resolveDrop({ type: 'group', id: 'g1', ids: ['g1'] }, { type: 'unfiled' }, 'inside', s));
    expect(next.groups.g1.folderId).toBeNull();
  });
  it('does nothing when the group is already in that folder', () => {
    expect(resolveDrop({ type: 'group', id: 'g1', ids: ['g1'] }, { type: 'folder', id: 'work' }, 'inside', s)).toBeNull();
  });
});

describe('resolveDrop: tabs', () => {
  it('reorders tabs within a group', () => {
    const next = apply(resolveDrop({ type: 'tab', id: 'a1', ids: ['a1'], groupId: 'g1' }, { type: 'tab', id: 'a2', groupId: 'g1' }, 'after', s));
    expect(next.groups.g1.tabs.map((x) => x.id)).toEqual(['a2', 'a1']);
  });
  it('moves tabs to another group at a position', () => {
    const next = apply(resolveDrop({ type: 'tab', id: 'a1', ids: ['a1', 'a2'], groupId: 'g1' }, { type: 'tab', id: 'd1', groupId: 'g4' }, 'before', s));
    expect(next.groups.g4.tabs.map((x) => x.id)).toEqual(['a1', 'a2', 'd1']);
    expect(next.groups.g1).toBeUndefined(); // emptied groups are removed
  });
  it('makes a new group when tabs land on a folder, and reports its id for renaming', () => {
    const a = resolveDrop({ type: 'tab', id: 'b1', ids: ['b1'], groupId: 'g2' }, { type: 'folder', id: 'home' }, 'inside', s, () => 'new1');
    expect(a && a.kind === 'apply' && a.newGroupId).toBe('new1');
    const next = apply(a);
    expect(next.groups.new1.folderId).toBe('home');
    expect(next.groups.new1.tabs.map((x) => x.id)).toEqual(['b1']);
  });
  it('makes a new group on the new-group zone', () => {
    const next = apply(resolveDrop({ type: 'tab', id: 'e1', ids: ['e1'], groupId: 'g5' }, { type: 'newGroup', folderId: 'work' }, 'inside', s, () => 'new2'));
    expect(next.groups.new2.folderId).toBe('work');
  });
  it('ignores a tab dropped on its own group card', () => {
    expect(resolveDrop({ type: 'tab', id: 'a1', ids: ['a1'], groupId: 'g1' }, { type: 'group', id: 'g1' }, 'inside', s)).toBeNull();
  });
});

describe('resolveDrop: live tabs from open windows', () => {
  it('saves into an existing group at the drop position', () => {
    const a = resolveDrop({ type: 'liveTab', tabId: 7, tabIds: [7] }, { type: 'tab', id: 'a2', groupId: 'g1' }, 'before', s);
    expect(a).toEqual({ kind: 'live', source: { type: 'liveTab', tabId: 7, tabIds: [7] }, dest: { type: 'group', groupId: 'g1', index: 1 } });
  });
  it('saves a window as a new group in a folder', () => {
    const a = resolveDrop({ type: 'liveWindow', windowId: 3 }, { type: 'folder', id: 'home' }, 'inside', s);
    expect(a && a.kind === 'live' && a.dest).toEqual({ type: 'newGroup', folderId: 'home', index: 0 });
  });
  it('has nowhere to go on the folder root zone', () => {
    expect(resolveDrop({ type: 'liveGroup', groupId: 1, windowId: 3 }, { type: 'folderRoot' }, 'inside', s)).toBeNull();
  });
});
