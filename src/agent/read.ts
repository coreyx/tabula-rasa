/**
 * Pure read helpers behind the agent's read tools: the library overview, pages of group summaries, full groups
 * and search. They take a library state and a revision string and never touch storage, so the service worker can
 * answer from its in-memory store and the helpers can be tested and timed in Node (REQ-3).
 */
import { childFolders, domainOf, groupsInFolder, type Folder, type Group, type Id, type LibraryState } from '../core/model';
import { matchGroup, parseQuery } from '../core/search';
import { sortGroups } from '../core/sort';
import { agentError, type ErrorBody } from './protocol';
import { pageSize, type ToolInput, type ToolResult } from './schemas';

/** How many tabs a group summary shows, so an agent can tell groups apart without reading every tab. */
export const SAMPLE_TABS = 5;

type Overview = ToolResult<'library_overview'>;
type GroupSummary = ToolResult<'list_groups'>['groups'][number];
type Paged<T> = { ok: true; value: T } | { ok: false; error: ErrorBody };

// ---------- Overview ----------

/**
 * The whole folder tree in display order (each folder followed by its sub-folders), with each folder's parent,
 * depth and the groups and tabs inside it and its sub-folders, matching the counts the dashboard's folder pane
 * shows (AC 3.1). Tabs are never included, so the overview stays small for any library size.
 */
export function overview(state: LibraryState, revision: string): Overview {
  // Count each folder's own groups once, then roll the counts up the tree, instead of walking it per folder.
  const own = new Map<Id | null, { groups: number; tabs: number }>();
  let tabTotal = 0;
  for (const g of Object.values(state.groups)) {
    const c = own.get(g.folderId) ?? { groups: 0, tabs: 0 };
    c.groups++;
    c.tabs += g.tabs.length;
    own.set(g.folderId, c);
    tabTotal += g.tabs.length;
  }
  const children = childrenByParent(state);
  const folders: Overview['folders'] = [];
  const visit = (f: Folder, depth: number): { groups: number; tabs: number } => {
    const entry: Overview['folders'][number] = { id: f.id, name: f.name, parentId: f.parentId, depth, groups: 0, tabs: 0 };
    if (f.color) entry.color = f.color;
    folders.push(entry);
    const total = { ...(own.get(f.id) ?? { groups: 0, tabs: 0 }) };
    for (const kid of children.get(f.id) ?? []) {
      const k = visit(kid, depth + 1);
      total.groups += k.groups;
      total.tabs += k.tabs;
    }
    entry.groups = total.groups;
    entry.tabs = total.tabs;
    return total;
  };
  for (const root of children.get(null) ?? []) visit(root, 0);
  const tags = Object.values(state.tags)
    .sort((a, b) => a.order - b.order)
    .map((t) => ({ id: t.id, name: t.name, color: t.color }));
  return {
    folders,
    tags,
    unfiled: own.get(null) ?? { groups: 0, tabs: 0 },
    totals: { folders: folders.length, groups: Object.keys(state.groups).length, tabs: tabTotal },
    revision,
  };
}

/** Child folders of every folder, each list in display order. */
function childrenByParent(state: LibraryState): Map<Id | null, Folder[]> {
  const out = new Map<Id | null, Folder[]>();
  for (const f of Object.values(state.folders)) {
    const list = out.get(f.parentId) ?? [];
    list.push(f);
    out.set(f.parentId, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.order - b.order);
  return out;
}

// ---------- Group summaries and pages ----------

/** A compact view of one group: no tabs beyond a small sample (decision 9). */
export function summarizeGroup(g: Group): GroupSummary {
  return {
    id: g.id,
    title: g.title,
    folderId: g.folderId,
    tagIds: g.tagIds,
    starred: !!g.starred,
    locked: !!g.locked,
    tabCount: g.tabs.length,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
    sample: g.tabs.slice(0, SAMPLE_TABS).map((t) => ({ title: t.title, domain: domainOf(t.url) })),
  };
}

/**
 * The groups `list_groups` covers, in the order the dashboard shows them: a folder's groups in their manual order,
 * followed by each sub-folder's in tree order when sub-folders are included; Unfiled in manual order; and, with no
 * folder given, every group newest first like the dashboard's All groups view.
 */
export function groupsFor(state: LibraryState, folderId: Id | null | undefined, includeSubfolders: boolean): Group[] | null {
  if (folderId === undefined) return sortGroups(Object.values(state.groups), 'newest');
  if (folderId === null) return groupsInFolder(state, null);
  if (!state.folders[folderId]) return null;
  if (!includeSubfolders) return groupsInFolder(state, folderId);
  const out: Group[] = [];
  const walk = (id: Id) => {
    out.push(...groupsInFolder(state, id));
    for (const kid of childFolders(state, id)) walk(kid.id);
  };
  walk(folderId);
  return out;
}

/** One page of group summaries for `list_groups`. An unknown folder is `not-found`; a stale cursor is `conflict`. */
export function listGroups(state: LibraryState, revision: string, params: ToolInput<'list_groups'>): Paged<ToolResult<'list_groups'>> {
  const scope = `groups:${params.folderId === undefined ? '*' : String(params.folderId)}:${params.includeSubfolders ? 1 : 0}`;
  const start = readCursor(params.cursor, revision, scope);
  if (!start.ok) return start;
  const groups = groupsFor(state, params.folderId, !!params.includeSubfolders);
  if (!groups) return { ok: false, error: agentError('not-found', `There is no folder with id ${params.folderId}.`, { id: params.folderId }) };
  const size = pageSize(params.limit);
  const page = groups.slice(start.value, start.value + size);
  const end = start.value + page.length;
  return {
    ok: true,
    value: { groups: page.map(summarizeGroup), nextCursor: end < groups.length ? makeCursor(revision, scope, end) : null, revision },
  };
}

// ---------- Full groups ----------

/** Full groups with every tab, for `get_groups` (AC 3.3). Ids that don't exist are listed under `missing`. */
export function getGroups(state: LibraryState, revision: string, ids: readonly Id[]): ToolResult<'get_groups'> {
  const groups: ToolResult<'get_groups'>['groups'] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const g = state.groups[id];
    if (!g) {
      missing.push(id);
      continue;
    }
    const full: ToolResult<'get_groups'>['groups'][number] = {
      id: g.id,
      title: g.title,
      folderId: g.folderId,
      tagIds: g.tagIds,
      starred: !!g.starred,
      locked: !!g.locked,
      createdAt: g.createdAt,
      updatedAt: g.updatedAt,
      tabs: g.tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, starred: !!t.starred, pinned: !!t.pinned })),
    };
    if (g.note) full.note = g.note;
    groups.push(full);
  }
  return { groups, missing, revision };
}

// ---------- Search ----------

/**
 * Searches with the dashboard's query syntax and matching rules and returns the same groups, in the same order,
 * that the dashboard's All groups view shows for that query (AC 3.4), each with the ids of its matching tabs.
 */
export function search(state: LibraryState, revision: string, params: ToolInput<'search_library'>): Paged<ToolResult<'search_library'>> {
  const scope = `search:${params.query}`;
  const start = readCursor(params.cursor, revision, scope);
  if (!start.ok) return start;
  const q = parseQuery(params.query);
  const hits: { group: Group; tabIds: Id[] }[] = [];
  for (const g of sortGroups(Object.values(state.groups), 'newest')) {
    const m = matchGroup(g, q, { state });
    if (!m.matches) continue;
    const tabIds = m.tabIds ? g.tabs.filter((t) => m.tabIds!.has(t.id)).map((t) => t.id) : g.tabs.map((t) => t.id);
    // The dashboard hides a group whose match narrowed it to no tabs, so this does too.
    if (m.tabIds && !tabIds.length) continue;
    hits.push({ group: g, tabIds });
  }
  const size = pageSize(params.limit);
  const page = hits.slice(start.value, start.value + size);
  const end = start.value + page.length;
  return {
    ok: true,
    value: {
      groups: page.map((h) => ({ ...summarizeGroup(h.group), matchingTabIds: h.tabIds })),
      total: hits.length,
      nextCursor: end < hits.length ? makeCursor(revision, scope, end) : null,
      revision,
    },
  };
}

// ---------- Cursors ----------

/**
 * Cursors are opaque to agents but are only an offset tied to the revision and to the list they came from, so a
 * page never mixes two versions of the library (REQ-3.0.5). Base64url keeps them safe to pass around as text.
 */
export function makeCursor(revision: string, scope: string, offset: number): string {
  return toBase64Url(JSON.stringify({ r: revision, s: scope, o: offset }));
}

/** The offset a cursor points at: 0 with no cursor, `conflict` when the library changed since, `invalid` when it isn't ours. */
export function readCursor(cursor: string | undefined, revision: string, scope: string): Paged<number> {
  if (cursor === undefined) return { ok: true, value: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(cursor));
  } catch {
    parsed = null;
  }
  const c = parsed as { r?: unknown; s?: unknown; o?: unknown } | null;
  if (!c || typeof c.r !== 'string' || typeof c.s !== 'string' || typeof c.o !== 'number' || !Number.isInteger(c.o) || c.o < 0) {
    return { ok: false, error: agentError('invalid', 'The cursor is not one this server gave out. Start again without a cursor.', { path: ['cursor'] }) };
  }
  if (c.s !== scope) {
    return { ok: false, error: agentError('invalid', 'The cursor belongs to a different list. Start again without a cursor.', { path: ['cursor'] }) };
  }
  if (c.r !== revision) {
    return {
      ok: false,
      error: agentError('conflict', 'The library changed since this cursor was made. Start the list again without a cursor.', { revision }),
    };
  }
  return { ok: true, value: c.o };
}

/** Base64url of UTF-8 text, so cursors survive any revision or query characters. */
function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Inverse of {@link toBase64Url}. Throws on input that isn't base64, which {@link readCursor} reports as invalid. */
function fromBase64Url(text: string): string {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
