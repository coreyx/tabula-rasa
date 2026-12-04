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

/** Why a snapshot was taken. `agent` snapshots are taken before every agent change and kept to their own limit. */
export type SnapshotReason = 'auto' | 'update' | 'migration' | 'import' | 'delete-all' | 'manual' | 'agent';

export interface Snapshot {
  at: number;
  reason: SnapshotReason;
  groups: number;
  tabs: number;
  /** For agent snapshots: the change's summary. */
  label?: string;
  /** For agent snapshots: the name of the agent that made the change. */
  client?: string;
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
  /** For agent snapshots: the change's summary, shown in Backups. */
  label?: string;
  /** For agent snapshots: the agent's name, shown in Backups. */
  client?: string;
}

export interface TakeSnapshotOptions {
  force?: boolean;
  /** Minimum time since the last snapshot of the same reason. Defaults to 5 minutes for 'auto', 0 otherwise. */
  minIntervalMs?: number;
  now?: number;
  /** Use these raw keys instead of reading storage (e.g. the data before a migration). */
  data?: KeyValues;
  storage?: chrome.storage.StorageArea;
  /** Summary of the change about to happen (agent snapshots). */
  label?: string;
  /** Name of the agent about to make the change (agent snapshots). */
  client?: string;
}

/** Options for {@link pruneSnapshots}. */
export interface PruneOptions {
  /** Most agent snapshots to keep. Left out, agent snapshots are not pruned at all. */
  agentLimit?: number;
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
    const meta: SnapshotMeta = { ts, at: s.at ?? ts, reason: s.reason ?? 'manual', groups: s.groups ?? 0, tabs: s.tabs ?? 0 };
    if (typeof s.label === 'string') meta.label = s.label;
    if (typeof s.client === 'string') meta.client = s.client;
    list.push(meta);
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
    if (opts.label !== undefined) snap.label = meta.label = opts.label;
    if (opts.client !== undefined) snap.client = meta.client = opts.client;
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
 * Keeps at most `limit` snapshots other than agent snapshots. Automatic snapshots are pruned first (oldest first),
 * so the snapshots taken before an update, migration, import or delete-all survive bursts of editing; those are only
 * pruned when they alone exceed the limit. Agent snapshots never count against `limit`, so a busy agent can't push
 * out the user's own snapshots (REQ-6.0.3); with `agentLimit` they are trimmed, oldest first, to their own limit.
 * Returns the removed timestamps.
 */
export function pruneSnapshots(limit: number, storage: chrome.storage.StorageArea = local(), opts: PruneOptions = {}): Promise<number[]> {
  return serial(async () => {
    const index = await readIndex(storage);
    const oldestFirst = [...index].reverse();
    const doomed: number[] = [];
    if (opts.agentLimit !== undefined) {
      const agent = oldestFirst.filter((m) => m.reason === 'agent');
      doomed.push(...agent.slice(0, Math.max(0, agent.length - Math.max(0, Math.floor(opts.agentLimit)))).map((m) => m.ts));
    }
    const others = oldestFirst.filter((m) => m.reason !== 'agent');
    let excess = others.length - Math.max(0, Math.floor(limit));
    for (const m of others) if (excess > 0 && m.reason === 'auto') { doomed.push(m.ts); excess--; }
    for (const m of others) if (excess > 0 && m.reason !== 'auto' && !doomed.includes(m.ts)) { doomed.push(m.ts); excess--; }
    if (!doomed.length) return [];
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
