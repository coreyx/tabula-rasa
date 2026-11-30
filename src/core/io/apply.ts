/** Merges an ImportResult into a library with fresh ids. Pure: returns a new state. */
import {
  childFolders,
  DEFAULT_TAGS,
  emptyState,
  groupsInFolder,
  newId,
  ordersForInsert,
  type Folder,
  type Group,
  type Id,
  type LibraryState,
  type SavedTab,
  type Tag,
} from '../model';
import { createTag, deleteTag } from '../ops';
import type { ImportResult } from './types';

export type ImportMode = 'merge' | 'replace';

export interface ApplyImportOptions {
  /** Folder that receives the import's top-level folders and unfiled groups (merge only). */
  targetFolderId?: Id | null;
  now?: number;
}

const TAG_COLORS = ['#3b82f6', '#22c55e', '#a855f7', '#f97316', '#14b8a6', '#ef4444', '#eab308', '#ec4899'];

/**
 * Applies an import. 'replace' starts from emptyState() (callers snapshot first); 'merge' keeps the library and puts
 * imported groups on top of their folders and imported folders after existing siblings. Tags are matched by name,
 * case-insensitively; missing ones are created. Settings and rules in the result are left to the caller.
 */
export function applyImport(state: LibraryState, result: ImportResult, mode: ImportMode, opts: ApplyImportOptions = {}): LibraryState {
  const now = opts.now ?? Date.now();
  let next: LibraryState = mode === 'replace' ? emptyState() : state;

  // ---- Tags ----
  if (mode === 'replace' && result.deletedDefaultTags) {
    const gone = new Set(result.deletedDefaultTags);
    for (const d of DEFAULT_TAGS) if (gone.has(d.id) && !result.tags.some((t) => t.name.toLowerCase() === d.name.toLowerCase())) next = deleteTag(next, d.id);
  }
  const tagMap = new Map<string, Id>();
  const byName = new Map<string, Tag>();
  for (const t of Object.values(next.tags)) byName.set(t.name.trim().toLowerCase(), t);
  for (const t of result.tags) {
    const key = t.name.trim().toLowerCase();
    if (!key) continue;
    const existing = byName.get(key);
    if (existing) {
      tagMap.set(t.id, existing.id);
      if (mode === 'replace' && t.color && t.color !== existing.color) {
        next = { ...next, tags: { ...next.tags, [existing.id]: { ...existing, color: t.color } } };
      }
      continue;
    }
    const id = newId();
    next = createTag(next, { id, name: t.name, color: t.color ?? TAG_COLORS[byName.size % TAG_COLORS.length] });
    byName.set(key, next.tags[id]);
    tagMap.set(t.id, id);
  }
  if (mode === 'replace' && result.tags.length) {
    // Reproduce the exported tag order: imported tags first, in file order, then any remaining defaults.
    const ordered = [...new Set(result.tags.map((t) => tagMap.get(t.id)).filter((id): id is Id => !!id))];
    const rest = Object.values(next.tags)
      .filter((t) => !ordered.includes(t.id))
      .sort((a, b) => a.order - b.order)
      .map((t) => t.id);
    const tags = { ...next.tags };
    [...ordered, ...rest].forEach((id, i) => (tags[id] = { ...tags[id], order: i + 1 }));
    next = { ...next, tags };
  }

  // ---- Folders ----
  const target = mode === 'merge' && opts.targetFolderId && next.folders[opts.targetFolderId] ? opts.targetFolderId : null;
  const known = new Set(result.folders.map((f) => f.id));
  const folderMap = new Map<string, Id>();
  const seen = new Set<string>();
  const pending = result.folders.filter((f) => !seen.has(f.id) && !!seen.add(f.id));
  const parentOf = (ref: string | null): Id | null | undefined => {
    if (ref === null || !known.has(ref)) return target;
    return folderMap.get(ref); // undefined = parent not created yet
  };
  const collapsed: Id[] = [];
  const createBatch = (batch: typeof pending, parents: (Id | null)[]) => {
    // Group by parent so each sibling list gets consecutive orders after existing siblings.
    const byParent = new Map<Id | null, number[]>();
    parents.forEach((p, i) => byParent.set(p, [...(byParent.get(p) ?? []), i]));
    const folders = { ...next.folders };
    for (const [parent, idxs] of byParent) {
      const siblings = childFolders({ ...next, folders }, parent).map((f) => f.order);
      const orders = ordersForInsert(siblings, siblings.length, idxs.length);
      idxs.forEach((i, k) => {
        const src = batch[i];
        const f: Folder = { id: newId(), name: src.name.trim() || 'Folder', parentId: parent, order: orders[k], createdAt: src.createdAt ?? now };
        if (src.color) f.color = src.color;
        if (src.collapsed) collapsed.push(f.id);
        folders[f.id] = f;
        folderMap.set(src.id, f.id);
      });
    }
    next = { ...next, folders };
  };
  let remaining = pending;
  while (remaining.length) {
    const ready = remaining.filter((f) => parentOf(f.parentId) !== undefined);
    // Cycles in the source: attach what is left to the import root.
    const batch = ready.length ? ready : remaining;
    createBatch(
      batch,
      batch.map((f) => parentOf(f.parentId) ?? target),
    );
    remaining = remaining.filter((f) => !folderMap.has(f.id));
  }
  if (collapsed.length) {
    const folders = { ...next.folders };
    for (const id of collapsed) folders[id] = { ...folders[id], collapsed: true };
    next = { ...next, folders };
  }

  // ---- Groups ----
  const byFolder = new Map<Id | null, number[]>();
  const folderOf = result.groups.map((g) => (g.folderId !== null && folderMap.has(g.folderId) ? (folderMap.get(g.folderId) as Id) : target));
  folderOf.forEach((f, i) => byFolder.set(f, [...(byFolder.get(f) ?? []), i]));
  const groups = { ...next.groups };
  for (const [folderId, idxs] of byFolder) {
    const existing = groupsInFolder(next, folderId).map((g) => g.order);
    // Imported groups go on top, keeping their relative order.
    const orders = ordersForInsert(existing, 0, idxs.length);
    idxs.forEach((i, k) => {
      const src = result.groups[i];
      const createdAt = src.createdAt ?? now - i;
      const tabs: SavedTab[] = src.tabs.map((t) => {
        const tab: SavedTab = { id: newId(), url: t.url, title: t.title };
        if (t.favIconUrl) tab.favIconUrl = t.favIconUrl;
        if (t.pinned) tab.pinned = true;
        if (t.starred) tab.starred = true;
        if (t.nativeGroup) tab.nativeGroup = { ...t.nativeGroup };
        return tab;
      });
      const g: Group = {
        id: newId(),
        title: src.title,
        folderId,
        order: orders[k],
        createdAt,
        updatedAt: src.updatedAt ?? createdAt,
        tagIds: [...new Set(src.tagIds.map((t) => tagMap.get(t)).filter((t): t is Id => !!t))],
        tabs,
      };
      if (src.note) g.note = src.note;
      if (src.starred) g.starred = true;
      if (src.locked) g.locked = true;
      if (src.collapsed) g.collapsed = true;
      groups[g.id] = g;
    });
  }
  return { ...next, groups };
}
