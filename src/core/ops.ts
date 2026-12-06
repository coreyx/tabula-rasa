/**
 * Pure state transitions. Every function takes a LibraryState and returns a new one without mutating the input.
 * Ids for new entities are passed in by the caller so the functions stay deterministic and testable.
 */
import {
  byOrder,
  childFolders,
  DEFAULT_TAGS,
  descendantFolderIds,
  groupsInFolder,
  ordersForInsert,
  type Folder,
  type Group,
  type Id,
  type LibraryState,
  type SavedTab,
  type Tag,
} from './model';

export class OpError extends Error {
  constructor(
    public code: 'cycle' | 'not-found' | 'locked' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

const now = () => Date.now();

function clampIndex(index: number | undefined, length: number): number {
  if (index === undefined || index < 0 || index > length) return length;
  return index;
}

function withGroups(state: LibraryState, changed: Group[], removed: Id[] = []): LibraryState {
  const groups = { ...state.groups };
  for (const g of changed) groups[g.id] = g;
  for (const id of removed) delete groups[id];
  return { ...state, groups };
}

function withFolders(state: LibraryState, changed: Folder[], removed: Id[] = []): LibraryState {
  const folders = { ...state.folders };
  for (const f of changed) folders[f.id] = f;
  for (const id of removed) delete folders[id];
  return { ...state, folders };
}

function requireGroup(state: LibraryState, id: Id): Group {
  const g = state.groups[id];
  if (!g) throw new OpError('not-found', `Group ${id} not found`);
  return g;
}

function requireFolder(state: LibraryState, id: Id): Folder {
  const f = state.folders[id];
  if (!f) throw new OpError('not-found', `Folder ${id} not found`);
  return f;
}

const MIN_GAP = 1e-6;

function tooTight(items: { order: number }[]): boolean {
  for (let i = 1; i < items.length; i++) if (items[i].order - items[i - 1].order < MIN_GAP) return true;
  return false;
}

/** Renumbers a folder's subfolders 1..n when repeated inserts have squeezed their order values too close. */
function respaceFolders(state: LibraryState, parentId: Id | null): LibraryState {
  const kids = childFolders(state, parentId);
  if (!tooTight(kids)) return state;
  return withFolders(
    state,
    kids.map((f, i) => ({ ...f, order: i + 1 })),
  );
}

/** Renumbers the groups in a folder 1..n when their order values get too close. */
function respaceGroups(state: LibraryState, folderId: Id | null): LibraryState {
  const groups = groupsInFolder(state, folderId);
  if (!tooTight(groups)) return state;
  return withGroups(
    state,
    groups.map((g, i) => ({ ...g, order: i + 1 })),
  );
}

// ---------------- Folders ----------------

export interface CreateFolderInput {
  id: Id;
  name: string;
  parentId?: Id | null;
  index?: number;
  color?: string;
  createdAt?: number;
}

export function createFolder(state: LibraryState, input: CreateFolderInput): LibraryState {
  const parentId = input.parentId ?? null;
  if (parentId) requireFolder(state, parentId);
  const siblings = childFolders(state, parentId);
  const index = clampIndex(input.index, siblings.length);
  const [order] = ordersForInsert(
    siblings.map((f) => f.order),
    index,
    1,
  );
  const folder: Folder = {
    id: input.id,
    name: input.name.trim() || 'New folder',
    parentId,
    order,
    createdAt: input.createdAt ?? now(),
    ...(input.color ? { color: input.color } : {}),
  };
  let next = withFolders(state, [folder]);
  // Make sure the new folder is visible.
  if (parentId && state.folders[parentId].collapsed) {
    next = withFolders(next, [{ ...next.folders[parentId], collapsed: false }]);
  }
  return respaceFolders(next, parentId);
}

export function renameFolder(state: LibraryState, id: Id, name: string): LibraryState {
  const f = requireFolder(state, id);
  const trimmed = name.trim();
  if (!trimmed || trimmed === f.name) return state;
  return withFolders(state, [{ ...f, name: trimmed }]);
}

export function setFolderColor(state: LibraryState, id: Id, color: string | undefined): LibraryState {
  const f = requireFolder(state, id);
  const next: Folder = { ...f };
  if (color) next.color = color;
  else delete next.color;
  return withFolders(state, [next]);
}

export function setFolderCollapsed(state: LibraryState, id: Id, collapsed: boolean): LibraryState {
  const f = requireFolder(state, id);
  if (!!f.collapsed === collapsed) return state;
  return withFolders(state, [{ ...f, collapsed }]);
}

/** Moves a folder under `parentId` at `index` among its new siblings (computed without the moved folder). */
export function moveFolder(state: LibraryState, id: Id, parentId: Id | null, index?: number): LibraryState {
  const f = requireFolder(state, id);
  if (parentId) {
    requireFolder(state, parentId);
    if (descendantFolderIds(state, id).has(parentId)) {
      throw new OpError('cycle', 'A folder cannot be moved into itself or one of its subfolders.');
    }
  }
  const siblings = childFolders(state, parentId).filter((s) => s.id !== id);
  const i = clampIndex(index, siblings.length);
  const [order] = ordersForInsert(
    siblings.map((s) => s.order),
    i,
    1,
  );
  let next = withFolders(state, [{ ...f, parentId, order }]);
  if (parentId && next.folders[parentId].collapsed) {
    next = withFolders(next, [{ ...next.folders[parentId], collapsed: false }]);
  }
  return respaceFolders(next, parentId);
}

/**
 * Deletes a folder. mode 'keep' moves its subfolders and groups up to the parent (appended at the end);
 * 'delete' removes the folder, all subfolders and all their groups (locked groups are kept and moved up).
 */
export function deleteFolder(state: LibraryState, id: Id, mode: 'keep' | 'delete'): LibraryState {
  const f = requireFolder(state, id);
  const parentId = f.parentId;
  if (mode === 'keep') {
    let next = state;
    const kids = childFolders(state, id);
    const parentKids = childFolders(state, parentId).filter((s) => s.id !== id);
    const folderOrders = ordersForInsert(
      parentKids.map((s) => s.order),
      parentKids.length,
      kids.length,
    );
    next = withFolders(
      next,
      kids.map((k, i) => ({ ...k, parentId, order: folderOrders[i] })),
      [id],
    );
    const groups = groupsInFolder(state, id);
    const parentGroups = groupsInFolder(state, parentId);
    const groupOrders = ordersForInsert(
      parentGroups.map((g) => g.order),
      parentGroups.length,
      groups.length,
    );
    next = withGroups(
      next,
      groups.map((g, i) => ({ ...g, folderId: parentId, order: groupOrders[i] })),
    );
    return next;
  }
  const ids = descendantFolderIds(state, id);
  const doomed: Id[] = [];
  const keptLocked: Group[] = [];
  const parentGroups = groupsInFolder(state, parentId);
  for (const g of Object.values(state.groups)) {
    if (g.folderId && ids.has(g.folderId)) {
      if (g.locked) keptLocked.push(g);
      else doomed.push(g.id);
    }
  }
  const orders = ordersForInsert(
    parentGroups.map((g) => g.order),
    parentGroups.length,
    keptLocked.length,
  );
  let next = withFolders(state, [], [...ids]);
  next = withGroups(
    next,
    keptLocked.map((g, i) => ({ ...g, folderId: parentId, order: orders[i] })),
    doomed,
  );
  return next;
}

// ---------------- Groups ----------------

export interface CreateGroupInput {
  id: Id;
  title?: string;
  folderId?: Id | null;
  tabs: SavedTab[];
  index?: number;
  createdAt?: number;
  tagIds?: Id[];
  locked?: boolean;
  starred?: boolean;
  note?: string;
}

export function defaultGroupTitle(date: Date): string {
  const d = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const t = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${d}, ${t}`;
}

export function createGroup(state: LibraryState, input: CreateGroupInput): LibraryState {
  const folderId = input.folderId ?? null;
  if (folderId) requireFolder(state, folderId);
  const siblings = groupsInFolder(state, folderId);
  // New groups go to the top by default (newest first), like the reference extension.
  const index = input.index === undefined ? 0 : clampIndex(input.index, siblings.length);
  const [order] = ordersForInsert(
    siblings.map((g) => g.order),
    index,
    1,
  );
  const ts = input.createdAt ?? now();
  const group: Group = {
    id: input.id,
    title: input.title ?? '',
    folderId,
    order,
    createdAt: ts,
    updatedAt: ts,
    tagIds: (input.tagIds ?? []).filter((t) => state.tags[t]),
    tabs: input.tabs,
    ...(input.locked ? { locked: true } : {}),
    ...(input.starred ? { starred: true } : {}),
    ...(input.note ? { note: input.note } : {}),
  };
  return respaceGroups(withGroups(state, [group]), folderId);
}

export function renameGroup(state: LibraryState, id: Id, title: string): LibraryState {
  const g = requireGroup(state, id);
  const trimmed = title.trim();
  if (trimmed === g.title) return state;
  return withGroups(state, [{ ...g, title: trimmed, updatedAt: now() }]);
}

export function setGroupNote(state: LibraryState, id: Id, note: string): LibraryState {
  const g = requireGroup(state, id);
  const n = note.replace(/\s+$/, '');
  if ((g.note ?? '') === n) return state;
  const next: Group = { ...g, updatedAt: now() };
  if (n) next.note = n;
  else delete next.note;
  return withGroups(state, [next]);
}

export type GroupFlag = 'starred' | 'locked' | 'collapsed';

export function setGroupFlag(state: LibraryState, ids: Id[], flag: GroupFlag, value: boolean): LibraryState {
  const changed: Group[] = [];
  for (const id of ids) {
    const g = state.groups[id];
    if (!g || !!g[flag] === value) continue;
    const next: Group = { ...g };
    if (value) next[flag] = true;
    else delete next[flag];
    if (flag !== 'collapsed') next.updatedAt = now();
    changed.push(next);
  }
  return changed.length ? withGroups(state, changed) : state;
}

export function setAllCollapsed(state: LibraryState, ids: Id[], collapsed: boolean): LibraryState {
  return setGroupFlag(state, ids, 'collapsed', collapsed);
}

export function setGroupTags(state: LibraryState, id: Id, tagIds: Id[]): LibraryState {
  const g = requireGroup(state, id);
  const clean = [...new Set(tagIds.filter((t) => state.tags[t]))];
  return withGroups(state, [{ ...g, tagIds: clean, updatedAt: now() }]);
}

/** Adds the tag to all groups, or removes it from all of them if every group already has it. */
export function toggleTagOnGroups(state: LibraryState, ids: Id[], tagId: Id): LibraryState {
  if (!state.tags[tagId]) throw new OpError('not-found', `Tag ${tagId} not found`);
  const groups = ids.map((id) => state.groups[id]).filter(Boolean);
  const allHave = groups.every((g) => g.tagIds.includes(tagId));
  return withGroups(
    state,
    groups.map((g) => ({
      ...g,
      tagIds: allHave ? g.tagIds.filter((t) => t !== tagId) : [...new Set([...g.tagIds, tagId])],
      updatedAt: now(),
    })),
  );
}

/** Deletes groups. Locked groups are skipped unless force is set. */
export function deleteGroups(state: LibraryState, ids: Id[], opts: { force?: boolean } = {}): LibraryState {
  const removed = ids.filter((id) => state.groups[id] && (opts.force || !state.groups[id].locked));
  return removed.length ? withGroups(state, [], removed) : state;
}

/** Moves groups (keeping their relative order as given) into a folder at `index` among the remaining groups there. */
export function moveGroups(state: LibraryState, ids: Id[], folderId: Id | null, index?: number): LibraryState {
  if (folderId) requireFolder(state, folderId);
  const moving = ids.map((id) => requireGroup(state, id));
  const idSet = new Set(ids);
  const siblings = groupsInFolder(state, folderId).filter((g) => !idSet.has(g.id));
  const i = clampIndex(index, siblings.length);
  const orders = ordersForInsert(
    siblings.map((g) => g.order),
    i,
    moving.length,
  );
  return respaceGroups(
    withGroups(
      state,
      moving.map((g, k) => ({ ...g, folderId, order: orders[k], updatedAt: g.folderId === folderId ? g.updatedAt : now() })),
    ),
    folderId,
  );
}

/** Appends the tabs of `sourceIds` to `targetId` and deletes the sources. */
export function mergeGroups(state: LibraryState, targetId: Id, sourceIds: Id[]): LibraryState {
  const target = requireGroup(state, targetId);
  const sources = sourceIds.filter((id) => id !== targetId).map((id) => requireGroup(state, id));
  if (!sources.length) return state;
  const tabs = [...target.tabs, ...sources.flatMap((s) => s.tabs)];
  const tagIds = [...new Set([...target.tagIds, ...sources.flatMap((s) => s.tagIds)])];
  return withGroups(
    state,
    [{ ...target, tabs, tagIds, updatedAt: now() }],
    sources.map((s) => s.id),
  );
}

export function addTabsToGroup(state: LibraryState, groupId: Id, tabs: SavedTab[], index?: number): LibraryState {
  const g = requireGroup(state, groupId);
  const i = clampIndex(index, g.tabs.length);
  const next = [...g.tabs.slice(0, i), ...tabs, ...g.tabs.slice(i)];
  return withGroups(state, [{ ...g, tabs: next, updatedAt: now() }]);
}

export function replaceGroupTabs(state: LibraryState, groupId: Id, tabs: SavedTab[]): LibraryState {
  const g = requireGroup(state, groupId);
  return withGroups(state, [{ ...g, tabs, updatedAt: now() }]);
}

// ---------------- Tabs ----------------

/** Removes tabs from their groups; empty unlocked groups are deleted. Tabs in locked groups are kept unless force. */
function removeTabs(
  state: LibraryState,
  tabIds: Set<Id>,
  opts: { force?: boolean; keepEmpty?: Id } = {},
): { state: LibraryState; removed: SavedTab[] } {
  const changed: Group[] = [];
  const deleted: Id[] = [];
  const removed: SavedTab[] = [];
  for (const g of Object.values(state.groups)) {
    if (!g.tabs.some((t) => tabIds.has(t.id))) continue;
    if (g.locked && !opts.force) continue;
    const keep = g.tabs.filter((t) => {
      if (tabIds.has(t.id)) {
        removed.push(t);
        return false;
      }
      return true;
    });
    if (keep.length === 0 && !g.locked && g.id !== opts.keepEmpty) deleted.push(g.id);
    else changed.push({ ...g, tabs: keep, updatedAt: now() });
  }
  return { state: withGroups(state, changed, deleted), removed };
}

export function deleteTabs(state: LibraryState, tabIds: Id[], opts: { force?: boolean } = {}): LibraryState {
  return removeTabs(state, new Set(tabIds), opts).state;
}

function collectTabs(state: LibraryState, tabIds: Id[]): SavedTab[] {
  const want = new Set(tabIds);
  const found = new Map<Id, SavedTab>();
  for (const g of Object.values(state.groups)) for (const t of g.tabs) if (want.has(t.id)) found.set(t.id, t);
  return tabIds.map((id) => found.get(id)).filter((t): t is SavedTab => !!t);
}

/**
 * Moves tabs (in the given order) into `targetGroupId` at `index`, where index counts the target's tabs
 * excluding the moved ones. Moving always works, including out of locked groups (it is not a deletion).
 */
export function moveTabs(state: LibraryState, tabIds: Id[], targetGroupId: Id, index?: number): LibraryState {
  requireGroup(state, targetGroupId);
  const tabs = collectTabs(state, tabIds);
  if (!tabs.length) return state;
  const { state: without } = removeTabs(state, new Set(tabs.map((t) => t.id)), { force: true, keepEmpty: targetGroupId });
  const target = without.groups[targetGroupId];
  const i = clampIndex(index, target.tabs.length);
  const next = [...target.tabs.slice(0, i), ...tabs, ...target.tabs.slice(i)];
  return withGroups(without, [{ ...target, tabs: next, updatedAt: now() }]);
}

export interface NewGroupFromTabs {
  id: Id;
  title?: string;
  folderId?: Id | null;
  index?: number;
  createdAt?: number;
}

export function createGroupFromTabs(state: LibraryState, tabIds: Id[], input: NewGroupFromTabs): LibraryState {
  const tabs = collectTabs(state, tabIds);
  if (!tabs.length) return state;
  const { state: without } = removeTabs(state, new Set(tabs.map((t) => t.id)), { force: true });
  return createGroup(without, { ...input, tabs });
}

/**
 * Copies tabs in place: each copy is inserted directly after its original, in the same group, so a duplicate is
 * always next to what it duplicates. `newIds` maps an original's id to the id its copy gets (the caller makes them, which
 * keeps this pure). The copy keeps the title, link, icon and pinned/native-group details but not the star, so
 * duplicating doesn't double up starred items. Adding is allowed in a locked group (lock only guards deletion).
 */
export function duplicateTabs(state: LibraryState, tabIds: Id[], newIds: Record<Id, Id>): LibraryState {
  const want = new Set(tabIds.filter((id) => newIds[id]));
  const changed: Group[] = [];
  for (const g of Object.values(state.groups)) {
    if (!g.tabs.some((t) => want.has(t.id))) continue;
    const tabs = g.tabs.flatMap((t) => {
      if (!want.has(t.id)) return [t];
      const copy: SavedTab = { ...t, id: newIds[t.id] };
      delete copy.starred;
      return [t, copy];
    });
    changed.push({ ...g, tabs, updatedAt: now() });
  }
  return changed.length ? withGroups(state, changed) : state;
}

export function updateTab(state: LibraryState, tabId: Id, patch: Partial<Pick<SavedTab, 'title' | 'url' | 'starred'>>): LibraryState {
  for (const g of Object.values(state.groups)) {
    const i = g.tabs.findIndex((t) => t.id === tabId);
    if (i < 0) continue;
    const tab: SavedTab = { ...g.tabs[i], ...patch };
    if (patch.title !== undefined) tab.title = patch.title.trim() || tab.url;
    if (patch.url !== undefined) tab.url = patch.url.trim() || g.tabs[i].url;
    if (patch.starred === false) delete tab.starred;
    const tabs = [...g.tabs];
    tabs[i] = tab;
    return withGroups(state, [{ ...g, tabs, updatedAt: now() }]);
  }
  throw new OpError('not-found', `Tab ${tabId} not found`);
}

export function setTabsStarred(state: LibraryState, tabIds: Id[], starred: boolean): LibraryState {
  const want = new Set(tabIds);
  const changed: Group[] = [];
  for (const g of Object.values(state.groups)) {
    if (!g.tabs.some((t) => want.has(t.id))) continue;
    changed.push({
      ...g,
      tabs: g.tabs.map((t) => {
        if (!want.has(t.id)) return t;
        const n = { ...t };
        if (starred) n.starred = true;
        else delete n.starred;
        return n;
      }),
    });
  }
  return changed.length ? withGroups(state, changed) : state;
}

// ---------------- Tags ----------------

export function createTag(state: LibraryState, tag: { id: Id; name: string; color: string }): LibraryState {
  const order = Math.max(0, ...Object.values(state.tags).map((t) => t.order)) + 1;
  const next: Tag = { id: tag.id, name: tag.name.trim() || 'Tag', color: tag.color, order };
  return { ...state, tags: { ...state.tags, [next.id]: next } };
}

export function updateTag(state: LibraryState, id: Id, patch: Partial<Pick<Tag, 'name' | 'color'>>): LibraryState {
  const t = state.tags[id];
  if (!t) throw new OpError('not-found', `Tag ${id} not found`);
  const next = { ...t, ...patch };
  if (patch.name !== undefined) next.name = patch.name.trim() || t.name;
  return { ...state, tags: { ...state.tags, [id]: next } };
}

export function moveTag(state: LibraryState, id: Id, index: number): LibraryState {
  const tags = Object.values(state.tags).sort(byOrder);
  const t = state.tags[id];
  if (!t) throw new OpError('not-found', `Tag ${id} not found`);
  const others = tags.filter((x) => x.id !== id);
  const [order] = ordersForInsert(
    others.map((x) => x.order),
    clampIndex(index, others.length),
    1,
  );
  return { ...state, tags: { ...state.tags, [id]: { ...t, order } } };
}

export function deleteTag(state: LibraryState, id: Id): LibraryState {
  if (!state.tags[id]) return state;
  const tags = { ...state.tags };
  delete tags[id];
  const changed = Object.values(state.groups)
    .filter((g) => g.tagIds.includes(id))
    .map((g) => ({ ...g, tagIds: g.tagIds.filter((t) => t !== id) }));
  const isDefault = DEFAULT_TAGS.some((d) => d.id === id);
  return {
    ...withGroups({ ...state, tags }, changed),
    deletedDefaultTags: isDefault ? [...new Set([...state.deletedDefaultTags, id])] : state.deletedDefaultTags,
  };
}
