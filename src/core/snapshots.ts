/**
 * Local backups (REQ-16.0.1/16.0.2). Each snapshot is stored under `snap:<ts>` and holds the raw library keys
 * (core + every g:*). A small index under `snapIndex` lists snapshot metadata so listing never reads the data.
 */
import { needsMigration, migrate, repairState, type LibraryState } from './model';
import { CORE_KEY, GROUP_PREFIX, keysToState, type KeyValues } from './store';

export const SNAPSHOT_PREFIX = 'snap:';
export const SNAPSHOT_INDEX_KEY = 'snapIndex';
export const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
export const snapshotKey = (ts: number) => SNAPSHOT_PREFIX + ts;

export type SnapshotReason = 'auto' | 'update' | 'migration' | 'import' | 'delete-all' | 'manual';

export interface Snapshot {
  at: number;
  reason: SnapshotReason;
  groups: number;
  tabs: number;
  /** Raw storage keys of the library: core and every g:<id>. */
  data: KeyValues;
}

export interface SnapshotMeta {
  /** Storage key suffix; usually equal to `at`. */
  ts: number;
  at: number;
  reason: SnapshotReason;
  groups: number;
  tabs: number;
}

export interface TakeSnapshotOptions {
  force?: boolean;
  /** Minimum time since the last snapshot of the same reason. Defaults to 5 minutes for 'auto', 0 otherwise. */
  minIntervalMs?: number;
  now?: number;
  /** Use these raw keys instead of reading storage (e.g. the data before a migration). */
  data?: KeyValues;
  storage?: chrome.storage.StorageArea;
}

const local = () => chrome.storage.local;

export function isLibraryKey(key: string): boolean {
  return key === CORE_KEY || key.startsWith(GROUP_PREFIX);
}

function libraryKeys(raw: KeyValues): KeyValues {
  const out: KeyValues = {};
  for (const [k, v] of Object.entries(raw)) if (isLibraryKey(k) && v !== null && v !== undefined) out[k] = v;
  return out;
}

function count(data: KeyValues): { groups: number; tabs: number } {
  let groups = 0;
  let tabs = 0;
  for (const [k, v] of Object.entries(data)) {
    if (!k.startsWith(GROUP_PREFIX) || !v || typeof v !== 'object') continue;
    groups++;
    const t = (v as { tabs?: unknown[] }).tabs;
    if (Array.isArray(t)) tabs += t.length;
  }
  return { groups, tabs };
}

function isMeta(v: unknown): v is SnapshotMeta {
  if (!v || typeof v !== 'object') return false;
  const m = v as Record<string, unknown>;
  return typeof m.ts === 'number' && typeof m.at === 'number' && typeof m.reason === 'string';
}

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function readIndex(storage: chrome.storage.StorageArea): Promise<SnapshotMeta[]> {
  const raw = await storage.get(SNAPSHOT_INDEX_KEY);
  const idx = raw[SNAPSHOT_INDEX_KEY];
  if (Array.isArray(idx)) return idx.filter(isMeta).sort((a, b) => b.ts - a.ts);
  // No index yet (or it was lost): rebuild it from the snapshot keys.
  const all = await storage.get(null);
  const list: SnapshotMeta[] = [];
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith(SNAPSHOT_PREFIX) || !v || typeof v !== 'object') continue;
    const ts = Number(k.slice(SNAPSHOT_PREFIX.length));
    const s = v as Snapshot;
    if (!Number.isFinite(ts)) continue;
    list.push({ ts, at: s.at ?? ts, reason: s.reason ?? 'manual', groups: s.groups ?? 0, tabs: s.tabs ?? 0 });
  }
  return list.sort((a, b) => b.ts - a.ts);
}

/**
 * Takes a snapshot of the library. 'auto' snapshots are skipped (returning null) when the last auto snapshot is
 * younger than the minimum interval, or when there is no library yet. Other reasons always snapshot.
 */
export function takeSnapshot(reason: SnapshotReason, opts: TakeSnapshotOptions = {}): Promise<SnapshotMeta | null> {
  const storage = opts.storage ?? local();
  return serial(async () => {
    const now = opts.now ?? Date.now();
    const index = await readIndex(storage);
    const minInterval = opts.minIntervalMs ?? (reason === 'auto' ? AUTO_SNAPSHOT_INTERVAL_MS : 0);
    if (!opts.force && minInterval > 0) {
      const last = index.find((m) => m.reason === reason);
      if (last && now - last.at < minInterval) return null;
    }
    const data = libraryKeys(opts.data ?? (await storage.get(null)));
    if (reason === 'auto' && !opts.force && !data[CORE_KEY]) return null;
    let ts = now;
    while (index.some((m) => m.ts === ts)) ts++;
    const { groups, tabs } = count(data);
    const snap: Snapshot = { at: now, reason, groups, tabs, data };
    const meta: SnapshotMeta = { ts, at: now, reason, groups, tabs };
    await storage.set({ [snapshotKey(ts)]: snap, [SNAPSHOT_INDEX_KEY]: [meta, ...index] });
    return meta;
  });
}

/** Metadata of all snapshots, newest first. */
export function listSnapshots(storage: chrome.storage.StorageArea = local()): Promise<SnapshotMeta[]> {
  return serial(() => readIndex(storage));
}

export async function getSnapshot(ts: number, storage: chrome.storage.StorageArea = local()): Promise<Snapshot | null> {
  const raw = await storage.get(snapshotKey(ts));
  const s = raw[snapshotKey(ts)];
  return s && typeof s === 'object' ? (s as Snapshot) : null;
}

/**
 * Keeps at most `limit` snapshots. Automatic snapshots are pruned first (oldest first), so the snapshots taken
 * before an update, migration, import or delete-all survive bursts of editing; those are only pruned when they
 * alone exceed the limit. Returns the removed timestamps.
 */
export function pruneSnapshots(limit: number, storage: chrome.storage.StorageArea = local()): Promise<number[]> {
  return serial(async () => {
    const index = await readIndex(storage);
    const keep = Math.max(0, Math.floor(limit));
    let excess = index.length - keep;
    if (excess <= 0) return [];
    const oldestFirst = [...index].reverse();
    const doomed: number[] = [];
    for (const m of oldestFirst) if (excess > 0 && m.reason === 'auto') { doomed.push(m.ts); excess--; }
    for (const m of oldestFirst) if (excess > 0 && m.reason !== 'auto' && !doomed.includes(m.ts)) { doomed.push(m.ts); excess--; }
    const gone = new Set(doomed);
    await storage.set({ [SNAPSHOT_INDEX_KEY]: index.filter((m) => !gone.has(m.ts)) });
    await storage.remove(doomed.map(snapshotKey));
    return doomed;
  });
}

/** Removes one snapshot. */
export function deleteSnapshot(ts: number, storage: chrome.storage.StorageArea = local()): Promise<void> {
  return serial(async () => {
    const index = await readIndex(storage);
    await storage.set({ [SNAPSHOT_INDEX_KEY]: index.filter((m) => m.ts !== ts) });
    await storage.remove(snapshotKey(ts));
  });
}

/** Converts a snapshot to a library state (migrated and repaired), or null if it holds no library. */
export function snapshotToState(snap: Pick<Snapshot, 'data'>): LibraryState | null {
  let state = keysToState(snap.data ?? {});
  if (!state) return null;
  if (needsMigration(state)) state = migrate(state as unknown as Record<string, unknown>);
  return repairState(state);
}
