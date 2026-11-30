/** Core data model for Tabula Rasa. Everything here is plain JSON so it can be stored and exported as-is. */

export type Id = string;

export type TabGroupColor = 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange';
export const TAB_GROUP_COLORS: TabGroupColor[] = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

export interface NativeGroupInfo {
  /** Groups tabs that came from the same native tab group within one saved group. */
  key: string;
  title: string;
  color: TabGroupColor;
}

export interface SavedTab {
  id: Id;
  url: string;
  title: string;
  favIconUrl?: string;
  pinned?: boolean;
  starred?: boolean;
  nativeGroup?: NativeGroupInfo;
}

export interface Group {
  id: Id;
  title: string;
  folderId: Id | null;
  order: number;
  createdAt: number;
  updatedAt: number;
  note?: string;
  starred?: boolean;
  locked?: boolean;
  collapsed?: boolean;
  tagIds: Id[];
  tabs: SavedTab[];
}

export interface Folder {
  id: Id;
  name: string;
  parentId: Id | null;
  order: number;
  color?: string;
  collapsed?: boolean;
  createdAt: number;
}

export interface Tag {
  id: Id;
  name: string;
  color: string;
  order: number;
}

export interface LibraryState {
  version: number;
  folders: Record<Id, Folder>;
  tags: Record<Id, Tag>;
  groups: Record<Id, Group>;
  /** Default tag ids the user deleted, so they are never re-created. */
  deletedDefaultTags: Id[];
}

export const SCHEMA_VERSION = 1;

export const DEFAULT_TAGS: Tag[] = [
  { id: 'tag-work', name: 'Work', color: '#3b82f6', order: 1 },
  { id: 'tag-personal', name: 'Personal', color: '#22c55e', order: 2 },
  { id: 'tag-research', name: 'Research', color: '#a855f7', order: 3 },
  { id: 'tag-shopping', name: 'Shopping', color: '#f97316', order: 4 },
  { id: 'tag-reading', name: 'Reading', color: '#14b8a6', order: 5 },
];

export function emptyState(): LibraryState {
  const tags: Record<Id, Tag> = {};
  for (const t of DEFAULT_TAGS) tags[t.id] = { ...t };
  return { version: SCHEMA_VERSION, folders: {}, tags, groups: {}, deletedDefaultTags: [] };
}

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Random 12-character id (about 71 bits). */
export function newId(): Id {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length];
  return out;
}

// ---------- Ordering helpers (fractional indexing) ----------

/** Order value that sorts between a and b (either may be undefined for open ends). */
export function orderBetween(a: number | undefined, b: number | undefined): number {
  if (a === undefined && b === undefined) return 1;
  if (a === undefined) return (b as number) - 1;
  if (b === undefined) return a + 1;
  return (a + b) / 2;
}

/** Order values for inserting `count` items at `index` into a list already sorted by order. */
export function ordersForInsert(sortedOrders: number[], index: number, count: number): number[] {
  const before = index > 0 ? sortedOrders[index - 1] : undefined;
  const after = index < sortedOrders.length ? sortedOrders[index] : undefined;
  const out: number[] = [];
  if (before === undefined && after === undefined) {
    for (let i = 0; i < count; i++) out.push(i + 1);
  } else if (before === undefined) {
    for (let i = 0; i < count; i++) out.push((after as number) - (count - i));
  } else if (after === undefined) {
    for (let i = 0; i < count; i++) out.push(before + i + 1);
  } else {
    const step = (after - before) / (count + 1);
    for (let i = 0; i < count; i++) out.push(before + step * (i + 1));
  }
  return out;
}

export const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order;

// ---------- Queries ----------

export function childFolders(state: LibraryState, parentId: Id | null): Folder[] {
  return Object.values(state.folders)
    .filter((f) => f.parentId === parentId)
    .sort(byOrder);
}

export function groupsInFolder(state: LibraryState, folderId: Id | null): Group[] {
  return Object.values(state.groups)
    .filter((g) => g.folderId === folderId)
    .sort(byOrder);
}

/** All groups sorted the way the "All groups" view shows them in manual order: by folder tree, then order. */
export function allGroupsManual(state: LibraryState): Group[] {
  return Object.values(state.groups).sort((a, b) => b.createdAt - a.createdAt || a.order - b.order);
}

/** Ids of the folder and all its descendants. */
export function descendantFolderIds(state: LibraryState, folderId: Id): Set<Id> {
  const out = new Set<Id>([folderId]);
  let added = true;
  while (added) {
    added = false;
    for (const f of Object.values(state.folders)) {
      if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        added = true;
      }
    }
  }
  return out;
}

export function folderPath(state: LibraryState, folderId: Id | null): Folder[] {
  const path: Folder[] = [];
  let cur = folderId ? state.folders[folderId] : undefined;
  const seen = new Set<Id>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    path.unshift(cur);
    cur = cur.parentId ? state.folders[cur.parentId] : undefined;
  }
  return path;
}

export function folderDepth(state: LibraryState, folderId: Id): number {
  return folderPath(state, folderId).length - 1;
}

export function countTabs(groups: Iterable<Group>): number {
  let n = 0;
  for (const g of groups) n += g.tabs.length;
  return n;
}

export function folderCounts(state: LibraryState, folderId: Id, includeSub = true): { groups: number; tabs: number } {
  const ids = includeSub ? descendantFolderIds(state, folderId) : new Set([folderId]);
  let groups = 0;
  let tabs = 0;
  for (const g of Object.values(state.groups)) {
    if (g.folderId && ids.has(g.folderId)) {
      groups++;
      tabs += g.tabs.length;
    }
  }
  return { groups, tabs };
}

export function findTab(state: LibraryState, tabId: Id): { group: Group; tab: SavedTab; index: number } | undefined {
  for (const group of Object.values(state.groups)) {
    const index = group.tabs.findIndex((t) => t.id === tabId);
    if (index >= 0) return { group, tab: group.tabs[index], index };
  }
  return undefined;
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ---------- Validation ----------

/** Schemes that run code or embed content instead of opening a page. */
const BLOCKED_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'blob:']);
/** Schemes written without `//` that a saved tab can still use. */
const BARE_SCHEME = /^(mailto|about|chrome|file|view-source):/i;

/**
 * Turns what someone typed as a tab's link into a URL Chrome can open, or null if it can't be one.
 * "example.com/page" gets https:// added, because without a scheme Chrome would treat it as a path
 * inside the extension.
 */
export function normalizeEditedUrl(input: string): string | null {
  const v = input.trim();
  if (!v || /\s/.test(v)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) || BARE_SCHEME.test(v) || /^(javascript|data|vbscript|blob):/i.test(v);
  let u: URL;
  try {
    u = new URL(hasScheme ? v : 'https://' + v);
  } catch {
    return null;
  }
  if (BLOCKED_SCHEMES.has(u.protocol)) return null;
  // A bare word like "notes" is far more likely a typo than a host.
  if (!hasScheme && !u.hostname.includes('.') && u.hostname !== 'localhost') return null;
  return u.href;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isValidTab(v: unknown): v is SavedTab {
  return isObj(v) && typeof v.id === 'string' && typeof v.url === 'string' && typeof v.title === 'string';
}

export function isValidGroup(v: unknown): v is Group {
  return (
    isObj(v) &&
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    (v.folderId === null || typeof v.folderId === 'string') &&
    typeof v.order === 'number' &&
    typeof v.createdAt === 'number' &&
    Array.isArray(v.tagIds) &&
    Array.isArray(v.tabs) &&
    v.tabs.every(isValidTab)
  );
}

export function isValidFolder(v: unknown): v is Folder {
  return (
    isObj(v) &&
    typeof v.id === 'string' &&
    typeof v.name === 'string' &&
    (v.parentId === null || typeof v.parentId === 'string') &&
    typeof v.order === 'number'
  );
}

export function isValidTag(v: unknown): v is Tag {
  return isObj(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.color === 'string';
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

export function validateState(s: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(s)) return { ok: false, errors: ['state is not an object'] };
  if (typeof s.version !== 'number') errors.push('missing version');
  for (const key of ['folders', 'tags', 'groups'] as const) {
    if (!isObj(s[key])) errors.push(`${key} is not an object`);
  }
  if (errors.length) return { ok: false, errors };
  for (const [id, f] of Object.entries(s.folders as object)) if (!isValidFolder(f)) errors.push(`bad folder ${id}`);
  for (const [id, t] of Object.entries(s.tags as object)) if (!isValidTag(t)) errors.push(`bad tag ${id}`);
  for (const [id, g] of Object.entries(s.groups as object)) if (!isValidGroup(g)) errors.push(`bad group ${id}`);
  return { ok: errors.length === 0, errors };
}

/** Repairs references that may dangle after concurrent edits (missing parent folders, unknown tags, folder cycles). */
export function repairState(state: LibraryState): LibraryState {
  const folders = { ...state.folders };
  for (const f of Object.values(folders)) {
    if (f.parentId && !folders[f.parentId]) folders[f.id] = { ...f, parentId: null };
  }
  // Break cycles: walk up from each folder; if we revisit, detach.
  for (const f of Object.values(folders)) {
    const seen = new Set<Id>([f.id]);
    let cur = f.parentId ? folders[f.parentId] : undefined;
    while (cur) {
      if (seen.has(cur.id)) {
        folders[f.id] = { ...folders[f.id], parentId: null };
        break;
      }
      seen.add(cur.id);
      cur = cur.parentId ? folders[cur.parentId] : undefined;
    }
  }
  const groups: Record<Id, Group> = {};
  for (const g of Object.values(state.groups)) {
    const folderId = g.folderId && folders[g.folderId] ? g.folderId : null;
    const tagIds = g.tagIds.filter((t) => state.tags[t]);
    groups[g.id] = folderId === g.folderId && tagIds.length === g.tagIds.length ? g : { ...g, folderId, tagIds };
  }
  return { ...state, folders, groups };
}

// ---------- Migrations ----------

type Migration = (s: Record<string, unknown>) => Record<string, unknown>;
/** migrations[n] upgrades version n to n+1. */
export const MIGRATIONS: Record<number, Migration> = {};

export function needsMigration(s: { version?: number }): boolean {
  return (s.version ?? 0) < SCHEMA_VERSION;
}

export function migrate(raw: Record<string, unknown>): LibraryState {
  let s = { ...raw };
  let v = typeof s.version === 'number' ? s.version : 0;
  if (v === 0) {
    s = { ...emptyState(), ...s, version: 1 };
    v = 1;
  }
  while (v < SCHEMA_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new Error(`No migration from schema ${v}`);
    s = m(s);
    v++;
    s.version = v;
  }
  return s as unknown as LibraryState;
}
