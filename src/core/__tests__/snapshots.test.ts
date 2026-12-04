import { describe, expect, it } from 'vitest';
import { emptyState } from '../model';
import {
  deleteSnapshot,
  getSnapshot,
  listSnapshots,
  pruneSnapshots,
  SNAPSHOT_INDEX_KEY,
  snapshotKey,
  snapshotToState,
  takeSnapshot,
} from '../snapshots';
import { stateToKeys } from '../store';
import { sample } from './fixtures';

const MIN = 60 * 1000;
const local = () => chrome.storage.local as unknown as { data: Record<string, unknown> };

describe('snapshots', () => {
  it('snapshots only the library keys with counts', async () => {
    const lib = sample();
    await chrome.storage.local.set({ ...stateToKeys(lib), settings: { x: 1 }, history: [] });
    const meta = await takeSnapshot('manual', { now: 1000 });
    expect(meta).toEqual({ ts: 1000, at: 1000, reason: 'manual', groups: 4, tabs: 5 });
    const snap = await getSnapshot(1000);
    expect(Object.keys(snap!.data).sort()).toEqual(['core', 'g:g1', 'g:g2', 'g:g3', 'g:g4']);
    expect(snapshotToState(snap!)).toEqual(lib);
    expect(await getSnapshot(5)).toBeNull();
  });

  it('throttles auto snapshots to one per 5 minutes; others always run', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    expect(await takeSnapshot('auto', { now: 0 })).not.toBeNull();
    expect(await takeSnapshot('auto', { now: 4 * MIN })).toBeNull();
    expect(await takeSnapshot('update', { now: 4 * MIN })).not.toBeNull();
    expect(await takeSnapshot('update', { now: 4 * MIN })).not.toBeNull(); // same ms: unique key
    expect(await takeSnapshot('auto', { now: 4 * MIN, force: true })).not.toBeNull();
    expect(await takeSnapshot('auto', { now: 10 * MIN })).not.toBeNull();
    expect(await takeSnapshot('manual', { now: 10 * MIN, minIntervalMs: MIN })).not.toBeNull();
    expect(await takeSnapshot('manual', { now: 10 * MIN + 1, minIntervalMs: MIN })).toBeNull();
    const list = await listSnapshots();
    expect(list.map((m) => m.reason)).toEqual(['manual', 'auto', 'auto', 'update', 'update', 'auto']);
    expect(list[3].ts).toBe(4 * MIN + 1);
  });

  it('skips auto snapshots when there is no library yet', async () => {
    expect(await takeSnapshot('auto', { now: 0 })).toBeNull();
    expect(await takeSnapshot('delete-all', { now: 0 })).toMatchObject({ groups: 0, tabs: 0 });
  });

  it('uses supplied raw data (e.g. before a migration)', async () => {
    const meta = await takeSnapshot('migration', { now: 5, data: { ...stateToKeys(sample()), other: 1 } });
    expect(meta!.groups).toBe(4);
    expect(Object.keys((await getSnapshot(5))!.data)).not.toContain('other');
  });

  it('prunes automatic snapshots first, then the oldest others', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    await takeSnapshot('update', { now: 1 });
    for (let i = 0; i < 5; i++) await takeSnapshot('auto', { now: 10 * MIN * (i + 1) });
    await takeSnapshot('delete-all', { now: 100 * MIN });
    const removed = await pruneSnapshots(3);
    expect(removed).toHaveLength(4);
    const list = await listSnapshots();
    expect(list.map((m) => m.reason)).toEqual(['delete-all', 'auto', 'update']);
    expect(local().data[snapshotKey(10 * MIN)]).toBeUndefined();
    expect(await pruneSnapshots(3)).toEqual([]);
    await pruneSnapshots(1);
    expect((await listSnapshots()).map((m) => m.reason)).toEqual(['delete-all']);
  });

  it('rebuilds a lost index and deletes single snapshots', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    await takeSnapshot('manual', { now: 1 });
    await takeSnapshot('manual', { now: 2 });
    await chrome.storage.local.remove(SNAPSHOT_INDEX_KEY);
    expect((await listSnapshots()).map((m) => m.ts)).toEqual([2, 1]);
    await deleteSnapshot(2);
    expect((await listSnapshots()).map((m) => m.ts)).toEqual([1]);
  });

  it('snapshotToState migrates and repairs, and returns null without core', () => {
    expect(snapshotToState({ data: {} })).toBeNull();
    const keys = stateToKeys(emptyState());
    (keys.core as { version: number }).version = 0;
    expect(snapshotToState({ data: keys })!.version).toBe(1);
  });
  it('agent snapshots carry their summary and agent, also when the index is rebuilt', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    const meta = await takeSnapshot('agent', { now: 5, label: 'Tidy research', client: 'Test agent' });
    expect(meta).toMatchObject({ reason: 'agent', label: 'Tidy research', client: 'Test agent', groups: 4 });
    expect(await getSnapshot(5)).toMatchObject({ label: 'Tidy research', client: 'Test agent' });
    await chrome.storage.local.remove(SNAPSHOT_INDEX_KEY);
    expect((await listSnapshots())[0]).toMatchObject({ reason: 'agent', label: 'Tidy research', client: 'Test agent' });
    const plain = await takeSnapshot('manual', { now: 6 });
    expect(plain).not.toHaveProperty('label');
  });

  it('keeps agent snapshots to their own limit and never lets them evict the user\'s snapshots (AC 6.3)', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    await takeSnapshot('import', { now: 1 });
    for (let i = 0; i < 8; i++) await takeSnapshot('auto', { now: 10 * MIN * (i + 1) });
    for (let i = 0; i < 25; i++) await takeSnapshot('agent', { now: 1000 * MIN + i, label: 'Change ' + i, client: 'Test agent' });
    await takeSnapshot('manual', { now: 2000 * MIN });
    const removed = await pruneSnapshots(20, undefined, { agentLimit: 20 });
    expect(removed).toHaveLength(5);
    const list = await listSnapshots();
    const agent = list.filter((m) => m.reason === 'agent');
    expect(agent).toHaveLength(20);
    // The oldest five agent snapshots went; the newest stayed.
    expect(agent.at(-1)!.label).toBe('Change 5');
    expect(local().data[snapshotKey(1000 * MIN)]).toBeUndefined();
    expect(list.filter((m) => m.reason === 'auto')).toHaveLength(8);
    expect(list.filter((m) => m.reason === 'import' || m.reason === 'manual')).toHaveLength(2);
  });

  it('without an agent limit leaves agent snapshots alone and does not count them', async () => {
    await chrome.storage.local.set(stateToKeys(sample()));
    for (let i = 0; i < 6; i++) await takeSnapshot('agent', { now: i + 1 });
    await takeSnapshot('manual', { now: 100 });
    await takeSnapshot('auto', { now: 200, force: true });
    expect(await pruneSnapshots(1)).toEqual([200]);
    expect((await listSnapshots()).filter((m) => m.reason === 'agent')).toHaveLength(6);
    expect(await pruneSnapshots(1, undefined, { agentLimit: 0 })).toHaveLength(6);
  });

  it('an agent snapshot restores like any other (AC 6.1)', async () => {
    const original = sample();
    await chrome.storage.local.set(stateToKeys(original));
    await takeSnapshot('agent', { now: 7, label: 'Before', client: 'Test agent' });
    const snap = await getSnapshot(7);
    expect(snapshotToState(snap!)).toEqual(original);
  });
});
