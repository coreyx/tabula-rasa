/**
 * Sync safety net (REQ-16.0.4): the most recent groups mirrored into chrome.storage.sync as `sn:meta` plus
 * chunks `sn:0..n`, holding only url + title per tab, within ~90 KB total and under 8 KB per item.
 * Pure packing/unpacking lives here so both the service worker and the dashboard can use it.
 */
import { emptyState, newId, type Group, type LibraryState, type SavedTab } from './model';
import { createGroup } from './ops';

export const SN_META_KEY = 'sn:meta';
export const SN_CHUNK_PREFIX = 'sn:';
export const snChunkKey = (i: number) => SN_CHUNK_PREFIX + i;
/** Total bytes the mirror may use in sync storage (quota is 100 KB). */
export const SN_BUDGET_BYTES = 90_000;
/** Bytes per item (quota is 8 KB including the key). */
export const SN_ITEM_BYTES = 8_000;
const MAX_TITLE = 300;
const MAX_URL = 2_000;

export interface MirrorTab {
  url: string;
  title: string;
}
export interface MirrorGroup {
  title: string;
  createdAt: number;
  tabs: MirrorTab[];
}
export interface MirrorMeta {
  v: 1;
  at: number;
  chunks: number;
  groups: number;
  tabs: number;
  /** Groups in the library when mirrored (more than `groups` means older ones were trimmed). */
  totalGroups: number;
}
export interface SyncMirror {
  meta: MirrorMeta;
  groups: MirrorGroup[];
}

/** One chunk entry: [group index, title, createdAt, [[url, title], ...]]; a large group spans several entries. */
type Entry = [number, string, number, [string, string][]];

const enc = new TextEncoder();
const bytes = (v: unknown) => enc.encode(JSON.stringify(v)).length;

/** Recent groups first (by last update, then creation). */
export function recentGroups(state: LibraryState): Group[] {
  return Object.values(state.groups)
    .filter((g) => g.tabs.length)
    .sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt) || b.createdAt - a.createdAt);
}

function packGroups(groups: Group[]): Entry[][] {
  const chunks: Entry[][] = [];
  let chunk: Entry[] = [];
  let size = 2; // "[]"
  const keyBytes = 8; // "sn:NNN"
  const flush = () => {
    if (chunk.length) chunks.push(chunk);
    chunk = [];
    size = 2;
  };
  groups.forEach((g, gi) => {
    const title = g.title.slice(0, MAX_TITLE);
    let entry: Entry = [gi, title, g.createdAt, []];
    let entrySize = bytes(entry) + 1;
    const startEntry = () => {
      entry = [gi, title, g.createdAt, []];
      entrySize = bytes(entry) + 1;
    };
    for (const t of g.tabs) {
      const pair: [string, string] = [t.url.slice(0, MAX_URL), (t.title || '').slice(0, MAX_TITLE)];
      const pairSize = bytes(pair) + 1;
      if (keyBytes + size + entrySize + pairSize > SN_ITEM_BYTES) {
        if (entry[3].length) chunk.push(entry);
        flush();
        startEntry();
      }
      entry[3].push(pair);
      entrySize += pairSize;
    }
    if (entry[3].length) {
      chunk.push(entry);
      size += entrySize;
    }
  });
  flush();
  return chunks;
}

/**
 * Packs the most recent groups into sync items. Oldest groups are dropped until everything (meta included)
 * fits the budget.
 */
export function packMirror(state: LibraryState, now: number = Date.now()): Record<string, unknown> {
  const all = recentGroups(state);
  const build = (n: number) => {
    const groups = all.slice(0, n);
    const chunks = packGroups(groups);
    const meta: MirrorMeta = {
      v: 1,
      at: now,
      chunks: chunks.length,
      groups: groups.length,
      tabs: groups.reduce((s, g) => s + g.tabs.length, 0),
      totalGroups: Object.keys(state.groups).length,
    };
    const items: Record<string, unknown> = { [SN_META_KEY]: meta };
    chunks.forEach((c, i) => (items[snChunkKey(i)] = c));
    return items;
  };
  const fits = (items: Record<string, unknown>) => itemsBytes(items) <= SN_BUDGET_BYTES;
  let items = build(all.length);
  if (fits(items)) return items;
  // Binary search for the largest number of recent groups that fits.
  let lo = 0;
  let hi = all.length - 1;
  items = build(0);
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = build(mid);
    if (fits(candidate)) {
      items = candidate;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return items;
}

/** Size as sync storage counts it: key plus JSON value, per item. */
export function itemsBytes(items: Record<string, unknown>): number {
  let n = 0;
  for (const [k, v] of Object.entries(items)) n += enc.encode(k).length + bytes(v);
  return n;
}

export function unpackMirror(raw: Record<string, unknown>): SyncMirror | null {
  const meta = raw[SN_META_KEY] as MirrorMeta | undefined;
  if (!meta || typeof meta !== 'object' || typeof meta.chunks !== 'number') return null;
  const byIndex = new Map<number, MirrorGroup>();
  for (let i = 0; i < meta.chunks; i++) {
    const chunk = raw[snChunkKey(i)];
    if (!Array.isArray(chunk)) continue;
    for (const e of chunk as Entry[]) {
      if (!Array.isArray(e) || typeof e[0] !== 'number' || !Array.isArray(e[3])) continue;
      let g = byIndex.get(e[0]);
      if (!g) {
        g = { title: String(e[1] ?? ''), createdAt: Number(e[2]) || meta.at, tabs: [] };
        byIndex.set(e[0], g);
      }
      for (const p of e[3]) if (Array.isArray(p) && typeof p[0] === 'string') g.tabs.push({ url: p[0], title: String(p[1] ?? p[0]) });
    }
  }
  const groups = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  return { meta, groups };
}

export async function readSyncMirror(storage: chrome.storage.StorageArea = chrome.storage.sync): Promise<SyncMirror | null> {
  try {
    return unpackMirror(await storage.get(null));
  } catch {
    return null;
  }
}

/** Pure: when the local library has no groups and the mirror has some, returns the mirror's groups to offer. */
export function syncRestoreOffer(local: LibraryState | null, mirror: SyncMirror | null): MirrorGroup[] | null {
  const localEmpty = !local || Object.keys(local.groups).length === 0;
  if (!localEmpty || !mirror || !mirror.groups.length) return null;
  return mirror.groups;
}

/** Loads the local library state and the sync mirror and applies syncRestoreOffer. */
export async function getSyncRestoreOffer(local: LibraryState | null): Promise<MirrorGroup[] | null> {
  return syncRestoreOffer(local, await readSyncMirror());
}

/** Adds mirror groups (with fresh ids) to a state, newest first, unfiled. */
export function mirrorGroupsToState(groups: MirrorGroup[], base: LibraryState = emptyState()): LibraryState {
  let s = base;
  // createGroup inserts at the top, so add oldest first to keep newest on top.
  for (const g of [...groups].reverse()) {
    const tabs: SavedTab[] = g.tabs.map((t) => ({ id: newId(), url: t.url, title: t.title || t.url }));
    s = createGroup(s, { id: newId(), title: g.title, tabs, createdAt: g.createdAt });
  }
  return s;
}
