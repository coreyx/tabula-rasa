/** The agent change pipeline: access, conflicts, snapshots, rollback and the lock (REQ-6, REQ-7, REQ-10). */
import { describe, expect, it } from 'vitest';
import { applyBatch } from '../../../agent/batch';
import type { Operation } from '../../../agent/schemas';
import { listAgentLog } from '../../../core/agentlog';
import { renameGroup } from '../../../core/ops';
import { SETTINGS_KEY, type AgentAccess } from '../../../core/settings';
import { listSnapshots } from '../../../core/snapshots';
import { groupKey, keysToState, stateToKeys, Store, type KeyValues } from '../../../core/store';
import { sample } from '../../../core/__tests__/fixtures';
import { AGENT_LOCKED_KEY, AgentService, type ChangeRequest, type Plan } from '../service';

const data = () => (chrome.storage.local as unknown as { data: KeyValues }).data;
const sessionData = () => (chrome.storage.session as unknown as { data: KeyValues }).data;
const client = { name: 'Test agent', version: '1.0' };

/**
 * chrome.storage.local with switchable failures: `failGroupSets` fails that many writes that touch a group key,
 * `failSnapshots` fails every snapshot write, and `corruptNextRead` rewrites one read of a list of keys.
 */
class Flaky {
  failGroupSets = 0;
  failSnapshots = false;
  corruptNextRead: ((out: KeyValues) => void) | null = null;
  private readonly inner = chrome.storage.local;
  async get(keys?: string | string[] | null) {
    const out = (await this.inner.get(keys as string[])) as KeyValues;
    if (Array.isArray(keys) && this.corruptNextRead) {
      const corrupt = this.corruptNextRead;
      this.corruptNextRead = null;
      corrupt(out);
    }
    return out;
  }
  async set(items: KeyValues) {
    const keys = Object.keys(items);
    if (this.failSnapshots && keys.some((k) => k.startsWith('snap:'))) throw new Error('quota (test)');
    if (this.failGroupSets > 0 && keys.some((k) => k.startsWith('g:') || k === 'core')) {
      this.failGroupSets--;
      throw new Error('quota (test)');
    }
    return this.inner.set(items);
  }
  remove(keys: string | string[]) {
    return this.inner.remove(keys);
  }
}

/** A loaded store and service over the sample library, with agent access at `level`. */
async function setup(level: AgentAccess = 'write') {
  await chrome.storage.local.set({ ...stateToKeys(sample()), [SETTINGS_KEY]: { agentAccess: level } });
  const storage = new Flaky();
  const store = new Store({ storage, listen: () => () => undefined });
  await store.load();
  let n = 0;
  const service = new AgentService({
    store,
    storage: storage as unknown as chrome.storage.StorageArea,
    session: chrome.storage.session,
    newId: () => 'id' + ++n,
  });
  return { storage, store, service };
}

/** A change request that runs `ops` through the batch engine. */
function batch(ops: Operation[], extra: Partial<ChangeRequest<Plan>> = {}): ChangeRequest<Plan> {
  return {
    tool: 'apply_changes',
    client,
    summary: 'Tidy test',
    plan: (state) => {
      const r = applyBatch(state, ops, { newId: () => 'new' + Math.random().toString(36).slice(2, 6), now: 1 });
      return r.ok ? { next: r.state, counts: r.counts } : r.error;
    },
    ...extra,
  };
}

const rename: Operation[] = [{ op: 'renameGroup', groupId: 'g1', title: 'Renamed by agent' }];
const createAndRename: Operation[] = [{ op: 'createGroup', ref: 'x', title: 'Brand new', tabs: [] }, ...rename];
const libraryNow = () => keysToState(data());

describe('AgentService.change', () => {
  it('applies a batch: snapshot first, one tagged undo entry, logged with counts', async () => {
    const { service, store } = await setup();
    const before = libraryNow();
    const r = await service.change(batch(rename));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.changeId).toBe('id1');
    expect(r.revision).toBe(store.revision());
    expect(libraryNow()!.groups.g1.title).toBe('Renamed by agent');
    const snaps = await listSnapshots();
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ reason: 'agent', label: 'Tidy test', client: 'Test agent', ts: r.snapshotTs });
    expect(keysToState((data()['snap:' + r.snapshotTs] as { data: KeyValues }).data)).toEqual(before);
    expect(store.lastUndoTag()).toBe('id1');
    expect(store.lastUndoLabel()).toBe('Tidy test');
    const [entry] = await listAgentLog();
    expect(entry).toMatchObject({ id: 'id1', result: 'applied', tool: 'apply_changes', client, counts: { groupsRenamed: 1 }, snapshotTs: r.snapshotTs });
  });

  it('with access off refuses and stores nothing, not even a log entry (AC 1.1)', async () => {
    const { service } = await setup('off');
    const before = JSON.stringify(data());
    const r = await service.change(batch(rename));
    expect(!r.ok && r.error.code).toBe('access-off');
    expect(JSON.stringify(data())).toBe(before);
  });

  it('with Read only refuses without touching the library, and logs the refusal (AC 1.2, 8.3)', async () => {
    const { service } = await setup('read');
    const before = libraryNow();
    const r = await service.change(batch(rename));
    expect(!r.ok && r.error.code).toBe('read-only');
    expect(libraryNow()).toEqual(before);
    expect(await listSnapshots()).toEqual([]);
    expect((await listAgentLog())[0]).toMatchObject({ result: 'refused', code: 'read-only' });
  });

  it('refuses a stale revision after a user edit, which survives (AC 4.4, 10.2)', async () => {
    const { service, store } = await setup();
    const revision = store.revision();
    // The user renames a group in a dashboard; this store hasn't heard about it yet.
    data()[groupKey('g2')] = renameGroup(store.getState(), 'g2', 'User edit').groups.g2;
    const r = await service.change(batch(rename, { expectRevision: revision }));
    expect(!r.ok && r.error).toMatchObject({ code: 'conflict', detail: { revision: store.revision() } });
    expect(libraryNow()!.groups.g2.title).toBe('User edit');
    expect(libraryNow()!.groups.g1.title).toBe('One');
    expect((await listAgentLog())[0]).toMatchObject({ result: 'refused', code: 'conflict' });
    const ok = await service.change(batch(rename, { expectRevision: store.revision() }));
    expect(ok.ok).toBe(true);
    expect(libraryNow()!.groups.g2.title).toBe('User edit');
  });

  it('refuses an invalid batch and logs its code (AC 8.3)', async () => {
    const { service } = await setup();
    const r = await service.change(batch([{ op: 'renameGroup', groupId: 'nope', title: 'x' }]));
    expect(!r.ok && r.error.code).toBe('not-found');
    expect(await listSnapshots()).toEqual([]);
    expect((await listAgentLog())[0]).toMatchObject({ result: 'refused', code: 'not-found' });
  });

  it('a dry run returns the effect without a snapshot or a write (REQ-6.0.5)', async () => {
    const { service, store } = await setup();
    const before = libraryNow();
    const revision = store.revision();
    const r = await service.change(batch(rename, { dryRun: true }));
    expect(r.ok && r.dryRun).toBe(true);
    expect(r.ok && r.changeId).toBeNull();
    expect(r.ok && r.plan.counts).toEqual({ groupsRenamed: 1 });
    expect(r.ok && r.revision).toBe(revision);
    expect(libraryNow()).toEqual(before);
    expect(await listSnapshots()).toEqual([]);
    expect(store.canUndo()).toBe(false);
    expect((await listAgentLog())[0]).toMatchObject({ result: 'dry-run', counts: { groupsRenamed: 1 } });
  });

  it('refuses when the snapshot cannot be written, leaving the library unchanged (AC 6.2)', async () => {
    const { service, storage, store } = await setup();
    const before = libraryNow();
    storage.failSnapshots = true;
    const r = await service.change(batch(rename));
    expect(!r.ok && r.error.code).toBe('snapshot-failed');
    expect(libraryNow()).toEqual(before);
    expect(store.getState()).toEqual(before);
    expect(store.canUndo()).toBe(false);
    expect((await listAgentLog())[0]).toMatchObject({ result: 'failed', code: 'snapshot-failed' });
  });

  it('rolls back to the snapshot when the write fails (AC 7.1)', async () => {
    const { service, storage, store } = await setup();
    const before = libraryNow();
    // The store retries a write three times; all three fail, the rollback's write then succeeds.
    storage.failGroupSets = 3;
    const r = await service.change(batch(createAndRename));
    expect(!r.ok && r.error.code).toBe('rolled-back');
    expect(libraryNow()).toEqual(before);
    expect(store.getState()).toEqual(before);
    expect(store.canUndo()).toBe(false);
    const [entry] = await listAgentLog();
    expect(entry).toMatchObject({ result: 'rolled-back', code: 'rolled-back' });
    expect(entry.snapshotTs).toBe((await listSnapshots())[0].ts);
  });

  it('rolls back when what was written does not read back, removing groups the change created (AC 7.2)', async () => {
    const { service, storage, store } = await setup();
    const before = libraryNow();
    storage.corruptNextRead = (out) => {
      for (const k of Object.keys(out)) if (k.startsWith('g:')) out[k] = { broken: true };
    };
    const r = await service.change(batch(createAndRename));
    expect(!r.ok && r.error.code).toBe('rolled-back');
    expect(libraryNow()).toEqual(before);
    expect(Object.keys(data()).filter((k) => k.startsWith('g:')).sort()).toEqual(['g:g1', 'g:g2', 'g:g3', 'g:g4']);
    expect(store.getState()).toEqual(before);
    // The change's undo entry went with it, so Undo can't replay it.
    expect(store.lastUndoTag()).toBeUndefined();
    expect(store.canUndo()).toBe(false);
  });

  it('locks agent changes when the rollback fails too, until the lock is cleared (AC 7.5)', async () => {
    const { service, storage } = await setup();
    storage.failGroupSets = 1000;
    const r = await service.change(batch(rename));
    expect(!r.ok && r.error.code).toBe('recovery-needed');
    const lock = await service.lock();
    expect(lock).toMatchObject({ snapshotTs: (await listSnapshots())[0].ts });
    expect(sessionData()[AGENT_LOCKED_KEY]).toBeDefined();
    expect((await listAgentLog())[0]).toMatchObject({ result: 'failed', code: 'recovery-needed' });

    storage.failGroupSets = 0;
    const again = await service.change(batch(rename));
    expect(!again.ok && again.error.code).toBe('recovery-needed');
    expect(libraryNow()!.groups.g1.title).toBe('One');

    await service.clearLock();
    expect(await service.lock()).toBeNull();
    expect((await service.change(batch(rename))).ok).toBe(true);
  });

  it('runs two simultaneous batches in turn, each with its own snapshot and undo entry (AC 10.3)', async () => {
    const { service, store } = await setup();
    const [a, b] = await Promise.all([
      service.change(batch(rename, { summary: 'First' })),
      service.change(batch([{ op: 'renameGroup', groupId: 'g2', title: 'Second rename' }], { summary: 'Second' })),
    ]);
    expect(a.ok && b.ok).toBe(true);
    const snaps = await listSnapshots();
    expect(snaps.map((s) => s.label).sort()).toEqual(['First', 'Second']);
    // The second snapshot already holds the first change.
    const second = snaps.find((s) => s.label === 'Second')!;
    expect(keysToState((data()['snap:' + second.ts] as { data: KeyValues }).data)!.groups.g1.title).toBe('Renamed by agent');
    expect(store.lastUndoLabel()).toBe('Second');
    expect(await store.undo()).toBe('Second');
    expect(store.lastUndoTag()).toBe(a.ok ? a.changeId : '');
    expect(await store.undo()).toBe('First');
    expect(libraryNow()).toEqual(store.getState());
    expect(store.getState().groups.g1.title).toBe('One');
  });

  it('prunes agent snapshots to the agent limit', async () => {
    const { service } = await setup();
    await chrome.storage.local.set({ [SETTINGS_KEY]: { agentAccess: 'write', agentSnapshotLimit: 5 } });
    for (let i = 0; i < 7; i++) {
      const r = await service.change(batch([{ op: 'renameGroup', groupId: 'g1', title: 'Name ' + i }]));
      expect(r.ok).toBe(true);
    }
    expect((await listSnapshots()).filter((m) => m.reason === 'agent')).toHaveLength(5);
  });

  it('a log that cannot be written never fails the change', async () => {
    const { service, storage } = await setup();
    const set = storage.set.bind(storage);
    storage.set = async (items: KeyValues) => {
      if ('agentLog' in items) throw new Error('log full (test)');
      return set(items);
    };
    expect((await service.change(batch(rename))).ok).toBe(true);
    expect(await listAgentLog()).toEqual([]);
  });

  it('an unchanged plan is applied without a write and still logged', async () => {
    const { service, store } = await setup();
    const r = await service.change({ tool: 'apply_changes', client: { name: 'No version' }, summary: 'Nothing', plan: (s) => ({ next: s, counts: {} }) });
    expect(r.ok).toBe(true);
    expect(store.canUndo()).toBe(false);
    expect((await listAgentLog())[0]).toMatchObject({ result: 'applied', client: { name: 'No version' } });
    expect((await listAgentLog())[0].client).not.toHaveProperty('version');
  });
});
