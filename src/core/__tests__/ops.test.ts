import { describe, expect, it } from 'vitest';
import { childFolders, emptyState, findTab, groupsInFolder } from '../model';
import {
  addTabsToGroup, createFolder, createGroup, createGroupFromTabs, createTag, defaultGroupTitle, deleteFolder, deleteGroups,
  deleteTabs, deleteTag, duplicateTabs, mergeGroups, moveFolder, moveGroups, moveTabs, moveTag, OpError, renameFolder, renameGroup,
  replaceGroupTabs, setAllCollapsed, setFolderCollapsed, setFolderColor, setGroupFlag, setGroupNote, setGroupTags,
  setTabsStarred, toggleTagOnGroups, updateTab, updateTag,
} from '../ops';
import { sample, tab } from './fixtures';

const ids = <T extends { id: string }>(xs: T[]) => xs.map((x) => x.id);

describe('folders', () => {
  it('creates at an index and never mutates input', () => {
    const s = sample();
    const frozen = JSON.stringify(s);
    const n = createFolder(s, { id: 'C', name: '  Gamma ', index: 1 });
    expect(ids(childFolders(n, null))).toEqual(['A', 'C', 'B']);
    expect(n.folders.C.name).toBe('Gamma');
    expect(JSON.stringify(s)).toBe(frozen);
  });
  it('expands a collapsed parent when a child is created or moved in', () => {
    let s = setFolderCollapsed(sample(), 'B', true);
    s = createFolder(s, { id: 'B1', name: 'b1', parentId: 'B' });
    expect(s.folders.B.collapsed).toBe(false);
    s = setFolderCollapsed(s, 'A', true);
    s = moveFolder(s, 'B1', 'A');
    expect(s.folders.A.collapsed).toBe(false);
  });
  it('renames, keeping the old name when blank', () => {
    let s = renameFolder(sample(), 'A', 'Renamed');
    expect(s.folders.A.name).toBe('Renamed');
    s = renameFolder(s, 'A', '   ');
    expect(s.folders.A.name).toBe('Renamed');
    expect(setFolderColor(s, 'A', '#f00').folders.A.color).toBe('#f00');
  });
  it('reorders and nests folders, refusing cycles', () => {
    const s = sample();
    expect(ids(childFolders(moveFolder(s, 'B', null, 0), null))).toEqual(['B', 'A']);
    const nested = moveFolder(s, 'B', 'A1');
    expect(nested.folders.B.parentId).toBe('A1');
    expect(() => moveFolder(s, 'A', 'A1')).toThrow(OpError);
    expect(() => moveFolder(s, 'A', 'A')).toThrow(/itself/);
    expect(() => moveFolder(s, 'zz', null)).toThrow(/not found/);
  });
  it('survives many inserts at the same spot without losing order', () => {
    let s = emptyState();
    s = createFolder(s, { id: 'first', name: 'first' });
    s = createFolder(s, { id: 'last', name: 'last' });
    for (let i = 0; i < 200; i++) s = createFolder(s, { id: 'f' + i, name: 'f' + i, index: 1 });
    const order = ids(childFolders(s, null));
    expect(order[0]).toBe('first');
    expect(order[1]).toBe('f199');
    expect(order.at(-1)).toBe('last');
    expect(new Set(childFolders(s, null).map((f) => f.order)).size).toBe(202);
  });
  it('deletes keeping contents (moved up to the parent)', () => {
    const s = deleteFolder(sample(), 'A', 'keep');
    expect(s.folders.A).toBeUndefined();
    expect(s.folders.A1.parentId).toBeNull();
    expect(s.groups.g1.folderId).toBeNull();
    expect(Object.keys(s.groups)).toHaveLength(4);
  });
  it('deletes with contents but keeps locked groups', () => {
    let s = setGroupFlag(sample(), ['g1'], 'locked', true);
    s = deleteFolder(s, 'A', 'delete');
    expect(s.folders.A1).toBeUndefined();
    expect(s.groups.g2).toBeUndefined();
    expect(s.groups.g1.folderId).toBeNull();
  });
});

describe('groups', () => {
  it('creates on top by default and drops unknown tags', () => {
    const s = createGroup(sample(), { id: 'n', folderId: 'A', tabs: [tab()], tagIds: ['tag-work', 'nope'], locked: true, starred: true, note: 'x' });
    expect(ids(groupsInFolder(s, 'A'))[0]).toBe('n');
    expect(s.groups.n.tagIds).toEqual(['tag-work']);
    expect(s.groups.n).toMatchObject({ locked: true, starred: true, note: 'x' });
    expect(() => createGroup(s, { id: 'x', folderId: 'missing', tabs: [] })).toThrow(OpError);
  });
  it('renames, notes, flags, tags', () => {
    let s = renameGroup(sample(), 'g1', ' New ');
    expect(s.groups.g1.title).toBe('New');
    s = setGroupNote(s, 'g1', 'hello');
    expect(s.groups.g1.note).toBe('hello');
    s = setGroupNote(s, 'g1', '');
    expect(s.groups.g1.note).toBeUndefined();
    s = setGroupFlag(s, ['g1', 'g2'], 'starred', true);
    expect(s.groups.g2.starred).toBe(true);
    s = setAllCollapsed(s, ['g1', 'g3'], true);
    expect(s.groups.g3.collapsed).toBe(true);
    s = setGroupTags(s, 'g1', ['tag-work', 'bogus']);
    expect(s.groups.g1.tagIds).toEqual(['tag-work']);
    s = toggleTagOnGroups(s, ['g1', 'g2'], 'tag-work');
    expect(s.groups.g2.tagIds).toContain('tag-work');
    s = toggleTagOnGroups(s, ['g1', 'g2'], 'tag-work');
    expect(s.groups.g1.tagIds).not.toContain('tag-work');
  });
  it('deletes, skipping locked groups unless forced', () => {
    let s = setGroupFlag(sample(), ['g1'], 'locked', true);
    s = deleteGroups(s, ['g1', 'g2']);
    expect(s.groups.g1).toBeDefined();
    expect(s.groups.g2).toBeUndefined();
    expect(deleteGroups(s, ['g1'], { force: true }).groups.g1).toBeUndefined();
    expect(deleteGroups(s, ['nope'])).toBe(s);
  });
  it('moves groups between folders at an index, keeping their given order', () => {
    const s = moveGroups(sample(), ['g1', 'g4'], 'B', 0);
    expect(ids(groupsInFolder(s, 'B'))).toEqual(['g1', 'g4', 'g3']);
    const back = moveGroups(s, ['g3'], 'B', 99);
    expect(ids(groupsInFolder(back, 'B'))).toEqual(['g1', 'g4', 'g3']);
    expect(ids(groupsInFolder(moveGroups(s, ['g3'], 'B', 0), 'B'))).toEqual(['g3', 'g1', 'g4']);
    expect(moveGroups(sample(), ['g1'], null).groups.g1.folderId).toBeNull();
  });
  it('merges groups', () => {
    const s = mergeGroups(setGroupTags(sample(), 'g3', ['tag-work']), 'g1', ['g3', 'g1']);
    expect(s.groups.g3).toBeUndefined();
    expect(s.groups.g1.tabs.map((t) => t.title)).toEqual(['a', 'b', 'd']);
    expect(s.groups.g1.tagIds).toEqual(['tag-work']);
    expect(mergeGroups(s, 'g1', [])).toBe(s);
  });
  it('adds and replaces tabs', () => {
    let s = addTabsToGroup(sample(), 'g1', [tab('https://x.com/', 'x')], 1);
    expect(s.groups.g1.tabs.map((t) => t.title)).toEqual(['a', 'x', 'b']);
    s = replaceGroupTabs(s, 'g1', [tab('https://y.com/', 'y')]);
    expect(s.groups.g1.tabs).toHaveLength(1);
  });
  it('makes a readable default title', () => {
    expect(defaultGroupTitle(new Date(2026, 10, 30, 14, 5))).toMatch(/2026/);
  });
});

describe('tabs', () => {
  it('deletes tabs and removes emptied unlocked groups', () => {
    const s = sample();
    const n = deleteTabs(s, [s.groups.g2.tabs[0].id, s.groups.g1.tabs[0].id]);
    expect(n.groups.g2).toBeUndefined();
    expect(n.groups.g1.tabs).toHaveLength(1);
  });
  it('keeps tabs in locked groups and keeps empty locked groups', () => {
    let s = setGroupFlag(sample(), ['g2'], 'locked', true);
    const id = s.groups.g2.tabs[0].id;
    expect(deleteTabs(s, [id]).groups.g2.tabs).toHaveLength(1);
    s = deleteTabs(s, [id], { force: true });
    expect(s.groups.g2.tabs).toHaveLength(0);
  });
  it('moves tabs within and across groups, including out of locked groups', () => {
    let s = sample();
    const [a, b] = s.groups.g1.tabs;
    s = moveTabs(s, [b.id], 'g1', 0);
    expect(s.groups.g1.tabs.map((t) => t.title)).toEqual(['b', 'a']);
    s = setGroupFlag(s, ['g1'], 'locked', true);
    s = moveTabs(s, [a.id], 'g3', 1);
    expect(s.groups.g3.tabs.map((t) => t.title)).toEqual(['d', 'a']);
    expect(s.groups.g1.tabs.map((t) => t.title)).toEqual(['b']);
    // Moving the last tab out of a group removes the emptied group.
    s = moveTabs(s, [s.groups.g2.tabs[0].id], 'g4');
    expect(s.groups.g2).toBeUndefined();
    expect(moveTabs(s, ['missing'], 'g4')).toBe(s);
  });
  it('creates a new group from tabs', () => {
    let s = sample();
    const id = s.groups.g1.tabs[0].id;
    s = createGroupFromTabs(s, [id], { id: 'ng', title: 'New', folderId: 'B' });
    expect(s.groups.ng.tabs.map((t) => t.id)).toEqual([id]);
    expect(s.groups.g1.tabs).toHaveLength(1);
    expect(createGroupFromTabs(s, ['nope'], { id: 'z' })).toBe(s);
  });
  it('edits and stars tabs', () => {
    let s = sample();
    const id = s.groups.g1.tabs[0].id;
    s = updateTab(s, id, { title: '  ', url: 'https://new.com/' });
    expect(findTab(s, id)?.tab).toMatchObject({ title: 'https://new.com/', url: 'https://new.com/' });
    s = setTabsStarred(s, [id], true);
    expect(findTab(s, id)?.tab.starred).toBe(true);
    s = updateTab(s, id, { starred: false });
    expect(findTab(s, id)?.tab.starred).toBeUndefined();
    expect(setTabsStarred(s, ['nope'], true)).toBe(s);
    expect(() => updateTab(s, 'nope', {})).toThrow(OpError);
  });
});

describe('duplicating tabs', () => {
  it('puts a copy right after its original with a new id', () => {
    const s = sample();
    const [a, b] = s.groups.g1.tabs;
    const n = duplicateTabs(s, [a.id], { [a.id]: 'copy-a' });
    expect(ids(n.groups.g1.tabs)).toEqual([a.id, 'copy-a', b.id]);
    expect(n.groups.g1.tabs[1]).toMatchObject({ url: a.url, title: a.title });
  });
  it('copies each of several tabs after its own original, across groups', () => {
    const s = sample();
    const [a, b] = s.groups.g1.tabs;
    const c = s.groups.g2.tabs[0];
    const n = duplicateTabs(s, [b.id, a.id, c.id], { [a.id]: 'ca', [b.id]: 'cb', [c.id]: 'cc' });
    expect(ids(n.groups.g1.tabs)).toEqual([a.id, 'ca', b.id, 'cb']);
    expect(ids(n.groups.g2.tabs)).toEqual([c.id, 'cc']);
    expect(n.groups.g3).toBe(s.groups.g3);
    expect(n.groups.g4).toBe(s.groups.g4);
  });
  it('drops the star but keeps the other details', () => {
    let s = sample();
    const a = s.groups.g1.tabs[0];
    s = updateTab(s, a.id, { starred: true });
    s = { ...s, groups: { ...s.groups, g1: { ...s.groups.g1, tabs: s.groups.g1.tabs.map((t) => (t.id === a.id ? { ...t, pinned: true, favIconUrl: 'https://a.example/i.png' } : t)) } } };
    const copy = duplicateTabs(s, [a.id], { [a.id]: 'x' }).groups.g1.tabs[1];
    expect(copy.starred).toBeUndefined();
    expect(copy).toMatchObject({ pinned: true, favIconUrl: 'https://a.example/i.png', url: a.url, title: a.title });
  });
  it('works in a locked group', () => {
    const s = setGroupFlag(sample(), ['g2'], 'locked', true);
    const c = s.groups.g2.tabs[0];
    expect(duplicateTabs(s, [c.id], { [c.id]: 'k' }).groups.g2.tabs).toHaveLength(2);
  });
  it('ignores unknown or unmapped ids and returns the same state when nothing is copied', () => {
    const s = sample();
    const a = s.groups.g1.tabs[0];
    expect(duplicateTabs(s, [], {})).toBe(s);
    expect(duplicateTabs(s, ['nope'], { nope: 'x' })).toBe(s);
    expect(duplicateTabs(s, [a.id], {})).toBe(s);
  });
});

describe('tags', () => {
  it('creates, renames, reorders and deletes tags', () => {
    let s = createTag(sample(), { id: 'tg', name: 'Mine', color: '#000' });
    expect(s.tags.tg.order).toBeGreaterThan(5);
    s = updateTag(s, 'tg', { name: ' ', color: '#fff' });
    expect(s.tags.tg).toMatchObject({ name: 'Mine', color: '#fff' });
    s = moveTag(s, 'tg', 0);
    expect(Object.values(s.tags).sort((a, b) => a.order - b.order)[0].id).toBe('tg');
    s = setGroupTags(s, 'g1', ['tag-work', 'tg']);
    s = deleteTag(s, 'tag-work');
    expect(s.tags['tag-work']).toBeUndefined();
    expect(s.groups.g1.tagIds).toEqual(['tg']);
    expect(s.deletedDefaultTags).toEqual(['tag-work']);
    expect(deleteTag(s, 'nope')).toBe(s);
    expect(() => updateTag(s, 'nope', {})).toThrow(OpError);
  });
});
