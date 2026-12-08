import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState, type LibraryState } from '../model';
import { createFolder, createGroup, deleteGroups, renameFolder, renameGroup } from '../ops';
import { CORE_KEY, diffStates, getStore, groupKey, keysToState, setStoreForTests, stateToKeys, Store, UNDO_KEY } from '../store';
import { sample, tab } from './fixtures';

const tick = () => new Promise((r) => setTimeout(r, 0));
const local = () => chrome.storage.local as unknown as { data: Record<string, unknown>; failNextSet: number; sortKeys: boolean };

describe('key mapping', () => {
  it('round-trips state through storage keys', () => {
    const s = sample();
    const keys = stateToKeys(s);
    expect(Object.keys(keys).sort()).toEqual([CORE_KEY, 'g:g1', 'g:g2', 'g:g3', 'g:g4'].sort());
    expect(keysToState(keys)).toEqual(s);
    expect(keysToState({})).toBeNull();
  });
  it('diffs only what changed', () => {
    const s = sample();
    const n = renameGroup(s, 'g1', 'x');
    expect(Object.keys(diffStates(s, n).after)).toEqual(['g:g1']);
    const d = diffStates(n, deleteGroups(n, ['g2']));
    expect(d.after).toEqual({ 'g:g2': null });
    expect(Object.keys(diffStates(s, renameFolder(s, 'A', 'z')).after)).toEqual([CORE_KEY]);
    const added = diffStates(s, createGroup(s, { id: 'new', tabs: [] }));
    expect(added.before['g:new']).toBeNull();
  });
});

describe('Store', () => {
  it('initialises an empty library on first load', async () => {
    const store = new Store();
    const s = await store.load();
    expect(s).toEqual(emptyState());
    expect(local().data[CORE_KEY]).toBeDefined();
    expect(store.isLoaded).toBe(true);
  });

  it('persists changes, writing only changed keys, and undoes/redoes them', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const store = new Store();
    await store.load();
    const setSpy = vi.spyOn(chrome.storage.local, 'set');
    await store.apply('Rename', (s) => renameGroup(s, 'g1', 'Renamed'));
    expect(Object.keys(setSpy.mock.calls[0][0]).sort()).toEqual(['g:g1', UNDO_KEY]);
    expect((local().data['g:g1'] as { title: string }).title).toBe('Renamed');
    expect(store.canUndo()).toBe(true);
    expect(store.lastUndoLabel()).toBe('Rename');

    await store.apply('Delete', (s) => deleteGroups(s, ['g2']));
    expect(local().data['g:g2']).toBeUndefined();
    expect(await store.undo()).toBe('Delete');
    expect(store.getState().groups.g2.title).toBe('Two');
    expect(local().data['g:g2']).toBeDefined();
    expect(await store.undo()).toBe('Rename');
    expect(store.getState().groups.g1.title).toBe('One');
    expect(await store.undo()).toBeUndefined();
    expect(store.canRedo()).toBe(true);
    expect(store.lastRedoLabel()).toBe('Rename');
    expect(await store.redo()).toBe('Rename');
    expect(store.getState().groups.g1.title).toBe('Renamed');
    // A new change clears the redo stack.
    await store.apply('Again', (s) => renameGroup(s, 'g3', 'x'));
    expect(store.canRedo()).toBe(false);
    expect(await store.redo()).toBeUndefined();
  });

  it('keeps undo history across reloads', async () => {
    const a = new Store();
    await a.load();
    await a.apply('Make folder', (s) => createFolder(s, { id: 'F', name: 'F' }));
    const b = new Store();
    await b.load();
    expect(b.lastUndoLabel()).toBe('Make folder');
    await b.undo();
    expect(b.getState().folders.F).toBeUndefined();
  });

  it('skips undo for non-undoable changes and no-ops', async () => {
    const store = new Store();
    await store.load();
    await store.apply('Quiet', (s) => createFolder(s, { id: 'Q', name: 'Q' }), { undoable: false });
    expect(store.canUndo()).toBe(false);
    const same = store.getState();
    expect(await store.apply('Nothing', (s) => s)).toBe(same);
  });

  it('rolls back and reports when a write fails', async () => {
    const store = new Store();
    await store.load();
    const events: string[] = [];
    store.subscribe((e) => events.push(e.type));
    local().failNextSet = 5;
    await expect(store.apply('Boom', (s) => createFolder(s, { id: 'X', name: 'X' }))).rejects.toThrow(/quota/);
    expect(store.getState().folders.X).toBeUndefined();
    expect(events).toContain('error');
    expect(store.canUndo()).toBe(false);
  });

  it('retries a transient write failure', async () => {
    const store = new Store();
    await store.load();
    local().failNextSet = 1;
    await store.apply('Retry', (s) => createFolder(s, { id: 'R', name: 'R' }));
    expect(store.getState().folders.R).toBeDefined();
  });

  it('serialises concurrent applies', async () => {
    const store = new Store();
    await store.load();
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => store.apply('g' + i, (s) => createGroup(s, { id: 'g' + i, tabs: [tab()] }))),
    );
    expect(Object.keys(store.getState().groups)).toHaveLength(10);
    expect(Object.keys(local().data).filter((k) => k.startsWith('g:'))).toHaveLength(10);
  });

  it('picks up changes made by another page and ignores its own echoes', async () => {
    const a = new Store();
    const b = new Store();
    await a.load();
    await b.load();
    const seen: string[] = [];
    b.subscribe((e) => seen.push(e.type));
    await a.apply('Folder', (s) => createFolder(s, { id: 'shared', name: 'Shared' }));
    await a.apply('Group', (s) => createGroup(s, { id: 'sg', folderId: 'shared', tabs: [tab()] }));
    await tick();
    expect(b.getState().folders.shared.name).toBe('Shared');
    expect(b.getState().groups.sg).toBeDefined();
    expect(seen).toContain('external');
    await a.apply('Remove', (s) => deleteGroups(s, ['sg']));
    await tick();
    expect(b.getState().groups.sg).toBeUndefined();
    // a's own echoes must not emit external events or revert later local edits
    const aSeen: string[] = [];
    a.subscribe((e) => aSeen.push(e.type));
    await a.apply('r1', (s) => renameFolder(s, 'shared', 'one'));
    await a.apply('r2', (s) => renameFolder(s, 'shared', 'two'));
    await tick();
    expect(a.getState().folders.shared.name).toBe('two');
    expect(aSeen).not.toContain('external');
    a.dispose();
    b.dispose();
  });

  it('migrates old data after taking a snapshot', async () => {
    await chrome.storage.local.set({ [CORE_KEY]: { folders: {}, tags: {} } });
    const snap = vi.fn(async () => undefined);
    const store = new Store({ onBeforeMigrate: snap });
    const s = await store.load();
    expect(snap).toHaveBeenCalledOnce();
    expect(s.version).toBe(1);
  });

  it('salvages corrupt data without overwriting it', async () => {
    const good = sample();
    await chrome.storage.local.set({ ...stateToKeys(good), 'g:bad': { id: 'bad', nope: true } });
    const store = new Store();
    const s = await store.load();
    expect(store.corrupt?.errors).toEqual(['bad group bad']);
    expect(s.groups.bad).toBeUndefined();
    expect(s.groups.g1.title).toBe('One');
    expect(local().data['g:bad']).toEqual({ id: 'bad', nope: true });
  });

  it('replaces everything undoably', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const store = new Store();
    await store.load();
    const fresh: LibraryState = createGroup(emptyState(), { id: 'only', tabs: [tab()] });
    await store.replaceAll('Import', fresh);
    expect(Object.keys(store.getState().groups)).toEqual(['only']);
    expect(local().data['g:g1']).toBeUndefined();
    await store.undo();
    expect(Object.keys(store.getState().groups).sort()).toEqual(['g1', 'g2', 'g3', 'g4']);
    await store.flush();
  });

  it('caps the undo history', async () => {
    const store = new Store();
    await store.load();
    for (let i = 0; i < 60; i++) await store.apply('f' + i, (s) => createFolder(s, { id: 'f' + i, name: 'f' }));
    const saved = local().data[UNDO_KEY] as { past: unknown[] };
    expect(saved.past).toHaveLength(50);
  });

  it('has a per-context singleton', () => {
    setStoreForTests(null);
    expect(getStore()).toBe(getStore());
    const mine = new Store();
    setStoreForTests(mine);
    expect(getStore()).toBe(mine);
    setStoreForTests(null);
  });

  it('applies undo of a group key that was added', async () => {
    const store = new Store();
    await store.load();
    await store.apply('add', (s) => createGroup(s, { id: 'z', tabs: [tab()] }));
    await store.undo();
    expect(store.getState().groups.z).toBeUndefined();
    expect(local().data[groupKey('z')]).toBeUndefined();
  });
});

describe('Store revision, refresh and tags (agent access)', () => {
  /** A store that never hears storage.onChanged, so only refresh() can pick up other pages' writes. */
  const deaf = () => new Store({ listen: () => () => undefined });

  it('bumps the revision on apply, undo and redo, but not on a no-op', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const store = deaf();
    await store.load();
    const r0 = store.revision();
    expect(r0).toMatch(/^[a-z0-9]+\.0$/);
    await store.apply('noop', (s) => s);
    expect(store.revision()).toBe(r0);
    await store.apply('rename', (s) => renameGroup(s, 'g1', 'x'));
    const r1 = store.revision();
    expect(r1).not.toBe(r0);
    await store.undo();
    const r2 = store.revision();
    expect(r2).not.toBe(r1);
    await store.redo();
    expect(store.revision()).not.toBe(r2);
  });

  it('a new store (a service-worker restart) never reuses an old revision', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const a = deaf();
    const b = deaf();
    await a.load();
    await b.load();
    expect(a.revision()).not.toBe(b.revision());
  });

  it('refresh picks up a write from another page before its change event arrives (AC 10.2)', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const store = deaf();
    await store.load();
    const before = store.revision();
    const untouched = store.getState().groups.g2;
    const edited = renameGroup(store.getState(), 'g1', 'Edited elsewhere');
    local().data[groupKey('g1')] = edited.groups.g1;
    expect(store.getState().groups.g1.title).toBe('One');
    const events: string[] = [];
    store.subscribe((e) => events.push(e.type));
    expect(await store.refresh()).toBe(true);
    expect(store.getState().groups.g1.title).toBe('Edited elsewhere');
    // Unchanged groups keep their identity, so the next diff writes only what really changes.
    expect(store.getState().groups.g2).toBe(untouched);
    expect(store.revision()).not.toBe(before);
    expect(events).toEqual(['external']);
    const same = store.revision();
    expect(await store.refresh()).toBe(false);
    expect(store.revision()).toBe(same);
  });

  it('refresh sees folders, removed groups and added groups', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const store = deaf();
    await store.load();
    const next = createGroup(renameFolder(deleteGroups(store.getState(), ['g3']), 'A', 'Renamed'), { id: 'n', tabs: [] });
    local().data = { ...stateToKeys(next) };
    expect(await store.refresh()).toBe(true);
    expect(store.getState().folders.A.name).toBe('Renamed');
    expect(store.getState().groups.g3).toBeUndefined();
    expect(store.getState().groups.n).toBeDefined();
  });

  it('refresh leaves an empty storage alone', async () => {
    const store = deaf();
    await store.load();
    local().data = {};
    expect(await store.refresh()).toBe(false);
  });

  it('an external change event bumps the revision', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const store = deaf();
    await store.load();
    const before = store.revision();
    store.onExternalChange({ [groupKey('g1')]: { newValue: renameGroup(store.getState(), 'g1', 'x').groups.g1 } });
    expect(store.revision()).not.toBe(before);
  });

  it('a tagged change is one undo entry that reverts the whole batch under its summary (AC 4.6)', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const store = deaf();
    await store.load();
    const original = store.getState();
    await store.apply('Tidy research', (s) => renameFolder(deleteGroups(renameGroup(s, 'g1', 'x'), ['g3']), 'B', 'y'), { tag: 'chg1' });
    expect(store.lastUndoTag()).toBe('chg1');
    expect(store.lastUndoLabel()).toBe('Tidy research');
    expect(await store.undo()).toBe('Tidy research');
    expect(store.getState()).toEqual(original);
    expect(keysToState(local().data)).toEqual(original);
    await store.redo();
    await store.apply('user edit', (s) => renameGroup(s, 'g2', 'z'));
    expect(store.lastUndoTag()).toBeUndefined();
  });
});

describe('Store with keys sorted by storage, as Chrome returns them', () => {
  beforeEach(() => {
    local().sortKeys = true;
  });
  afterEach(() => {
    local().sortKeys = false;
  });

  it('recognises the echoes of its own quick saves, while another page still takes them', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const a = new Store();
    const b = new Store();
    await a.load();
    await b.load();
    const aSeen: string[] = [];
    const bSeen: string[] = [];
    a.subscribe((e) => aSeen.push(e.type));
    b.subscribe((e) => bSeen.push(e.type));

    await Promise.all([
      a.apply('f1', (s) => renameFolder(s, 'A', 'folder one')),
      a.apply('f2', (s) => renameFolder(s, 'A', 'folder two')),
      a.apply('g1', (s) => renameGroup(s, 'g1', 'group one')),
      a.apply('g2', (s) => renameGroup(s, 'g1', 'group two')),
    ]);
    await tick();

    expect(a.getState().folders.A.name).toBe('folder two');
    expect(a.getState().groups.g1.title).toBe('group two');
    expect(aSeen).not.toContain('external');
    expect(b.getState().folders.A.name).toBe('folder two');
    expect(b.getState().groups.g1.title).toBe('group two');
    expect(bSeen).toContain('external');
    a.dispose();
    b.dispose();
  });

  it('refresh sees no change in what it saved itself, and replaces only a group another page changed', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    // Never hears storage.onChanged, so only refresh() compares memory with storage.
    const store = new Store({ listen: () => () => undefined });
    await store.load();
    // Objects the store made itself keep the order the code built them in, unlike the sorted copies in storage.
    await store.apply('add', (s) => createGroup(createFolder(s, { id: 'N', name: 'New' }), { id: 'mine', folderId: 'N', tabs: [tab()] }));
    const revision = store.revision();
    const groups = { ...store.getState().groups };
    const events: string[] = [];
    store.subscribe((e) => events.push(e.type));

    expect(await store.refresh()).toBe(false);
    expect(store.revision()).toBe(revision);
    expect(events).toEqual([]);
    for (const [id, g] of Object.entries(groups)) expect(store.getState().groups[id]).toBe(g);

    await chrome.storage.local.set({ [groupKey('g1')]: renameGroup(store.getState(), 'g1', 'Edited elsewhere').groups.g1 });
    expect(await store.refresh()).toBe(true);
    expect(store.getState().groups.g1.title).toBe('Edited elsewhere');
    expect(store.getState().groups.g1).not.toBe(groups.g1);
    for (const [id, g] of Object.entries(groups)) if (id !== 'g1') expect(store.getState().groups[id]).toBe(g);
  });
});
