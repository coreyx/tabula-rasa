/** Open tabs for agents: listing windows and saving chosen tabs through the agent pipeline (REQ-5). */
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChromeFake, FakeStorageArea } from '../../../../test/chrome-fake';
import { toolResultSchemas } from '../../../agent/schemas';
import { listAgentLog } from '../../../core/agentlog';
import { createFolder } from '../../../core/ops';
import { SETTINGS_KEY, type AgentAccess, type Settings } from '../../../core/settings';
import { listSnapshots } from '../../../core/snapshots';
import { keysToState, stateToKeys, Store, type KeyValues } from '../../../core/store';
import { sample } from '../../../core/__tests__/fixtures';
import { AgentService } from '../service';
import { listOpenTabs } from '../tabs';

const fake = () => chrome as unknown as ChromeFake;
const data = () => (chrome.storage.local as unknown as { data: KeyValues }).data;
const libraryNow = () => keysToState(data())!;
const client = { name: 'Test agent', version: '1.0' };

// Real Chrome hands stored objects back with their keys sorted, and an agent's read-back has to allow for that.
beforeEach(() => {
  (chrome.storage.local as unknown as FakeStorageArea).sortKeys = true;
});
const openIds = () => new Set(fake()._tabs.map((t) => t.id));

/** chrome.storage.local that fails the next `failGroupSets` writes touching the library. */
class Flaky {
  failGroupSets = 0;
  private readonly inner = chrome.storage.local;
  get(keys?: string | string[] | null) {
    return this.inner.get(keys as string[]);
  }
  async set(items: KeyValues) {
    if (this.failGroupSets > 0 && Object.keys(items).some((k) => k.startsWith('g:') || k === 'core')) {
      this.failGroupSets--;
      throw new Error('quota (test)');
    }
    return this.inner.set(items);
  }
  remove(keys: string | string[]) {
    return this.inner.remove(keys);
  }
}

/** The sample library plus a "Home" folder, a window of shop tabs, and a service at `level`. */
async function setup(level: AgentAccess = 'write', settings: Partial<Settings> = {}) {
  const state = createFolder(sample(), { id: 'home', name: 'Home', createdAt: 5 });
  await chrome.storage.local.set({ ...stateToKeys(state), [SETTINGS_KEY]: { agentAccess: level, ...settings } });
  const win = fake()._openWindow([
    { url: 'https://shop1.example/', title: 'Shop 1' },
    { url: 'https://shop2.example/', title: 'Shop 2', pinned: true },
    { url: 'https://shop3.example/', title: 'Shop 3' },
    { url: chrome.runtime.getURL('dashboard.html'), title: 'Tabula Rasa' },
    { url: 'chrome://newtab/', title: 'New Tab' },
    { url: 'https://a.com/', title: 'Already saved' },
  ]);
  const ids = fake()._tabs.filter((t) => t.windowId === win).map((t) => t.id!);
  const storage = new Flaky();
  const store = new Store({ storage, listen: () => () => undefined });
  await store.load();
  let n = 0;
  const service = new AgentService({ store, storage: storage as unknown as chrome.storage.StorageArea, newId: () => 'id' + ++n });
  return { win, ids, storage, store, service };
}

describe('list_open_tabs', () => {
  it("lists every window's tabs with ids, URLs and titles, leaving out only Tabula Rasa's own pages (AC 5.1)", async () => {
    const { win, ids } = await setup();
    const other = fake()._openWindow([{ url: 'https://news.example/', title: 'News' }, { url: 'https://g.example/', title: 'Grouped' }], false);
    const otherIds = fake()._tabs.filter((t) => t.windowId === other).map((t) => t.id!);
    fake()._addNativeGroup(other, [otherIds[1]], 'Work', 'blue');

    const r = await listOpenTabs();
    expect(toolResultSchemas.list_open_tabs.safeParse(r).success).toBe(true);
    expect(r.windows.map((w) => [w.windowId, w.focused])).toEqual([
      [win, true],
      [other, false],
    ]);
    expect(r.windows[0].tabs.map((t) => t.tabId)).toEqual([ids[0], ids[1], ids[2], ids[4], ids[5]]);
    expect(r.windows[0].tabs[1]).toEqual({ tabId: ids[1], windowId: win, title: 'Shop 2', url: 'https://shop2.example/', pinned: true, active: false });
    expect(r.windows[0].tabs[0].active).toBe(true);
    expect(r.windows[1].tabs[1].nativeGroup).toEqual({ title: 'Work', color: 'blue' });
    expect(r.windows[1].tabs[0].nativeGroup).toBeUndefined();
  });

  it('is answered by the service at Read only and refused with access off', async () => {
    const { service } = await setup('read');
    const r = await service.handle('list_open_tabs', {}, client);
    expect(r.ok && (r.result as { windows: unknown[] }).windows).toHaveLength(1);
    await chrome.storage.local.set({ [SETTINGS_KEY]: { agentAccess: 'off' } });
    const off = await service.handle('list_open_tabs', {}, client);
    expect(!off.ok && off.error.code).toBe('access-off');
  });
});

describe('save_open_tabs', () => {
  it('still skips incognito tabs when the user lets manual saves include them', async () => {
    const { ids, service } = await setup('write', { incognitoSaving: 'auto' });
    fake()._tabs.find((t) => t.id === ids[0])!.incognito = true;
    const r = await service.handle('save_open_tabs', { summary: 'Save', tabIds: [ids[0], ids[2]], target: { newGroup: { title: 'S' } } }, client);
    expect(r.ok && r.result).toMatchObject({ saved: 1, skipped: [{ tabId: ids[0], reason: 'not-saveable' }] });
  });

  it('saves three chosen tabs into a new "Shopping" group in "Home" and leaves them open (AC 5.2)', async () => {
    const { ids, service, store } = await setup();
    const r = await service.handle(
      'save_open_tabs',
      { summary: 'Save shopping', tabIds: [ids[0], ids[1], ids[2]], target: { newGroup: { title: 'Shopping', folderId: 'home' } } },
      client,
    );
    if (!r.ok) throw new Error(r.error.message);
    expect(toolResultSchemas.save_open_tabs.safeParse(r.result).success).toBe(true);
    const result = r.result as { changeId: string; groupId: string; saved: number; skipped: unknown[]; revision: string };
    expect(result).toMatchObject({ saved: 3, skipped: [], revision: store.revision() });
    const g = libraryNow().groups[result.groupId];
    expect(g).toMatchObject({ title: 'Shopping', folderId: 'home' });
    expect(g.tabs.map((t) => t.url)).toEqual(['https://shop1.example/', 'https://shop2.example/', 'https://shop3.example/']);
    // The pinned tab was chosen, so it is saved like in a manual "save this window".
    expect(g.tabs[1].pinned).toBe(true);
    expect([ids[0], ids[1], ids[2]].every((id) => openIds().has(id))).toBe(true);
    // Through the pipeline: snapshotted, logged, undoable.
    const snaps = await listSnapshots();
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ reason: 'agent', label: 'Save shopping' });
    expect((await listAgentLog())[0]).toMatchObject({ id: result.changeId, tool: 'save_open_tabs', result: 'applied', counts: { groupsCreated: 1, tabsSaved: 3 } });
    expect(store.lastUndoTag()).toBe(result.changeId);
  });

  it('adds to an existing group, and closes the tabs once saved when asked', async () => {
    const { ids, service } = await setup();
    const r = await service.handle('save_open_tabs', { summary: 'Add', tabIds: [ids[0], ids[2]], target: { groupId: 'g4' }, close: true }, client);
    expect(r.ok && r.result).toMatchObject({ groupId: 'g4', saved: 2 });
    expect(libraryNow().groups.g4.tabs.map((t) => t.url)).toEqual(['https://e.com/', 'https://shop1.example/', 'https://shop3.example/']);
    expect(openIds().has(ids[0]) || openIds().has(ids[2])).toBe(false);
    expect(openIds().has(ids[1])).toBe(true);
  });

  it('puts a new group in Unfiled with no folder named, whatever the auto-sort rules say', async () => {
    const { ids, service } = await setup();
    const r = await service.handle('save_open_tabs', { summary: 'Save', tabIds: [ids[0]], target: { newGroup: {} } }, client);
    const groupId = r.ok ? (r.result as { groupId: string }).groupId : '';
    expect(libraryNow().groups[groupId].folderId).toBeNull();
    expect(libraryNow().groups[groupId].title).toBeTruthy();
  });

  it('reports closed, unsaveable and duplicate tabs as skipped', async () => {
    const { ids, service } = await setup('write', { rejectDuplicates: true });
    const r = await service.handle('save_open_tabs', { summary: 'Mixed', tabIds: [ids[5], 9999, ids[3], ids[4], ids[0], ids[0]], target: { newGroup: {} } }, client);
    expect(r.ok && r.result).toMatchObject({
      saved: 1,
      skipped: [
        { tabId: ids[3], reason: 'not-saveable' },
        { tabId: ids[4], reason: 'not-saveable' },
        { tabId: ids[5], reason: 'duplicate' },
        { tabId: 9999, reason: 'closed' },
      ],
    });
  });

  it('respects the excluded-sites list', async () => {
    const { ids, service } = await setup('write', { excludedSites: ['shop1.example'] });
    const r = await service.handle('save_open_tabs', { summary: 'Save', tabIds: [ids[0], ids[2]], target: { newGroup: {} } }, client);
    expect(r.ok && r.result).toMatchObject({ saved: 1, skipped: [{ tabId: ids[0], reason: 'not-saveable' }] });
  });

  it('closes no tab and returns an error when the save fails in storage (AC 5.3)', async () => {
    const { ids, service, storage } = await setup();
    const before = libraryNow();
    // The store retries a write three times; all three fail, and the rollback then succeeds.
    storage.failGroupSets = 3;
    const r = await service.handle('save_open_tabs', { summary: 'Save', tabIds: [ids[0], ids[2]], target: { newGroup: {} }, close: true }, client);
    expect(!r.ok && r.error.code).toBe('rolled-back');
    expect(libraryNow()).toEqual(before);
    expect(openIds().has(ids[0]) && openIds().has(ids[2])).toBe(true);
  });

  it('refuses a target group or folder that does not exist, closing nothing', async () => {
    const { ids, service } = await setup();
    const group = await service.handle('save_open_tabs', { summary: 'x', tabIds: [ids[0]], target: { groupId: 'nope' }, close: true }, client);
    expect(!group.ok && group.error.code).toBe('not-found');
    const folder = await service.handle('save_open_tabs', { summary: 'x', tabIds: [ids[0]], target: { newGroup: { folderId: 'nope' } }, close: true }, client);
    expect(!folder.ok && folder.error.code).toBe('not-found');
    expect(openIds().has(ids[0])).toBe(true);
    expect((await listAgentLog()).map((e) => e.result)).toEqual(['refused', 'refused']);
  });

  it('refuses when nothing can be saved, logging the refusal and closing nothing', async () => {
    const { ids, service } = await setup('write', { rejectDuplicates: true });
    const r = await service.handle('save_open_tabs', { summary: 'x', tabIds: [ids[3], ids[5]], target: { newGroup: {} }, close: true }, client);
    expect(!r.ok && r.error).toMatchObject({
      code: 'invalid',
      detail: {
        skipped: [
          { tabId: ids[3], reason: 'not-saveable' },
          { tabId: ids[5], reason: 'duplicate' },
        ],
      },
    });
    expect(openIds().has(ids[5])).toBe(true);
    expect((await listAgentLog())[0]).toMatchObject({ tool: 'save_open_tabs', result: 'refused' });
  });

  it('is refused at Read only and with access off, closing nothing', async () => {
    const { ids, service } = await setup('read');
    const r = await service.handle('save_open_tabs', { summary: 'x', tabIds: [ids[0]], target: { newGroup: {} }, close: true }, client);
    expect(!r.ok && r.error.code).toBe('read-only');
    await chrome.storage.local.set({ [SETTINGS_KEY]: { agentAccess: 'off' } });
    const off = await service.handle('save_open_tabs', { summary: 'x', tabIds: [ids[0]], target: { newGroup: {} } }, client);
    expect(!off.ok && off.error.code).toBe('access-off');
    expect(openIds().has(ids[0])).toBe(true);
  });
});
