/** Pure mapping from a finished drag to the library operation it means (see the drop table in design.md). */
import { childFolders, descendantFolderIds, groupsInFolder, newId, type Id, type LibraryState } from '../../core/model';
import { createGroupFromTabs, mergeGroups, moveFolder, moveGroups, moveTabs } from '../../core/ops';
import { t } from '../i18n';
import type { DragData, DropData, DropPosition } from './types';

export type LiveDest = { type: 'group'; groupId: Id; index?: number } | { type: 'newGroup'; folderId: Id | null; index?: number };

export type DropAction =
  | { kind: 'apply'; label: string; fn: (s: LibraryState) => LibraryState; reorders: boolean; newGroupId?: Id }
  | { kind: 'live'; source: Extract<DragData, { type: 'liveTab' | 'liveGroup' | 'liveWindow' }>; dest: LiveDest }
  | { kind: 'refuse'; message: string }
  | null;

/**
 * @param dx Horizontal drag offset in pixels. When given for a folder dropped before or after another folder, the
 *   folder's nesting depth is projected from it, starting from the level of the gap it is dropped in (see
 *   projectFolder); without it the folder becomes the target's sibling.
 */
export function resolveDrop(active: DragData, over: DropData, position: DropPosition, state: LibraryState, makeId: () => Id = newId, dx?: number): DropAction {
  switch (active.type) {
    case 'folder':
      return resolveFolder(active.id, over, position, state, dx);
    case 'group':
      return resolveGroups(active.ids.length ? active.ids : [active.id], over, position, state);
    case 'tab':
      return resolveTabs(active.ids.length ? active.ids : [active.id], over, position, state, makeId);
    default:
      return resolveLive(active, over, position, state);
  }
}

/** Width of one nesting level in the sidebar tree, in CSS pixels (matches `.tree-indent` in app.css). */
export const FOLDER_INDENT = 14;

interface TreeRow {
  id: Id;
  parentId: Id | null;
  depth: number;
}

/** Folder rows in sidebar order, leaving out the children of collapsed folders (what the tree shows). */
export function folderRows(state: LibraryState): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (parentId: Id | null, depth: number) => {
    for (const f of childFolders(state, parentId)) {
      out.push({ id: f.id, parentId: f.parentId, depth });
      if (!f.collapsed) walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export interface FolderProjection {
  parentId: Id | null;
  index: number;
  depth: number;
}

/**
 * Where folder `id` lands when dropped in the gap before or after `targetId`, with its depth projected from the
 * horizontal drag offset (the flattened-tree pattern). The projection starts from the gap's own level, the depth of
 * the row above it, so a line between two top-level folders means top level and a line between or after the rows of
 * a sub-folder list means that list, whatever level the folder had before. The folder's own current spot is the one
 * exception: there it starts from the folder's own depth, so dropping it back where it was changes nothing. Moving
 * right by one indent then nests one level deeper, moving left un-nests. The depth is clamped to what the gap allows:
 * no deeper than one below the row above, and no shallower than the row below, so the folder never steals the row
 * below's parent (which also makes the line above a first sub-folder mean that sub-folder list). Returns null if
 * either folder isn't in the tree or the target is inside the dragged folder (that case is refused by the caller).
 */
export function projectFolder(state: LibraryState, id: Id, targetId: Id, position: 'before' | 'after', dx: number): FolderProjection | null {
  const rows = folderRows(state);
  const at = rows.findIndex((r) => r.id === id);
  if (at < 0) return null;
  const self = rows[at];
  // The row shown right above the folder now; the gap below it is the folder's own spot. It is never one of the
  // folder's descendants, since those come after the folder.
  const above = rows[at - 1];
  const moving = descendantFolderIds(state, id);
  moving.add(id);
  const list = rows.filter((r) => !moving.has(r.id));
  const ti = list.findIndex((r) => r.id === targetId);
  if (ti < 0) return null;
  const prev = position === 'before' ? list[ti - 1] : list[ti];
  const next = position === 'before' ? list[ti] : list[ti + 1];
  const max = prev ? prev.depth + 1 : 0;
  const min = next ? next.depth : 0;
  const start = !prev ? 0 : prev.id === above?.id ? self.depth : prev.depth;
  const depth = Math.max(min, Math.min(max, start + Math.round(dx / FOLDER_INDENT)));
  if (!prev) return { parentId: null, index: 0, depth: 0 };
  if (depth === prev.depth + 1) return { parentId: prev.id, index: 0, depth };
  // Climb from the row above to its ancestor at the projected depth; the folder goes right after that ancestor.
  let anchor: TreeRow = prev;
  while (anchor.depth > depth) anchor = rows.find((r) => r.id === anchor.parentId)!;
  const siblings = childFolders(state, anchor.parentId).filter((f) => f.id !== id);
  return { parentId: anchor.parentId, index: siblings.findIndex((f) => f.id === anchor.id) + 1, depth };
}

function resolveFolder(id: Id, over: DropData, position: DropPosition, state: LibraryState, dx?: number): DropAction {
  const folder = state.folders[id];
  if (!folder) return null;
  if (over.type === 'folderRoot') {
    return { kind: 'apply', label: t('opMoveFolder', 'Move folder'), fn: (s) => moveFolder(s, id, null), reorders: false };
  }
  if (over.type !== 'folder') return null;
  const target = state.folders[over.id];
  if (!target) return null;
  if (over.id === id) return null;
  if (position !== 'inside' && dx !== undefined) {
    const p = projectFolder(state, id, target.id, position, dx);
    if (p) {
      const cur = childFolders(state, folder.parentId).findIndex((f) => f.id === id);
      if (p.parentId === folder.parentId && p.index === cur) return null; // dropped where it already is
      const parent = p.parentId ? state.folders[p.parentId] : null;
      const label = parent && parent.id !== folder.parentId ? t('opNestFolder', 'Move folder into $1', [parent.name]) : t('opMoveFolder', 'Move folder');
      return { kind: 'apply', label, fn: (s) => moveFolder(s, id, p.parentId, p.index), reorders: false };
    }
  }
  const parentId = position === 'inside' ? target.id : target.parentId;
  if (parentId && descendantFolderIds(state, id).has(parentId)) {
    return { kind: 'refuse', message: t('errFolderCycle', "A folder can't go inside itself or one of its subfolders.") };
  }
  if (position === 'inside') {
    return { kind: 'apply', label: t('opNestFolder', 'Move folder into $1', [target.name]), fn: (s) => moveFolder(s, id, target.id), reorders: false };
  }
  const siblings = childFolders(state, target.parentId).filter((f) => f.id !== id);
  const i = siblings.findIndex((f) => f.id === target.id) + (position === 'after' ? 1 : 0);
  if (folder.parentId === target.parentId) {
    const cur = childFolders(state, target.parentId).findIndex((f) => f.id === id);
    if (cur === i) return null; // dropped where it already is
  }
  return { kind: 'apply', label: t('opMoveFolder', 'Move folder'), fn: (s) => moveFolder(s, id, target.parentId, i), reorders: true };
}

function resolveGroups(ids: Id[], over: DropData, position: DropPosition, state: LibraryState): DropAction {
  const moving = ids.filter((id) => state.groups[id]);
  if (!moving.length) return null;
  const n = moving.length;
  const label = n === 1 ? t('opMoveGroup', 'Move group') : t('opMoveGroups', 'Move $1 groups', [n]);
  switch (over.type) {
    case 'folder':
      if (!state.folders[over.id]) return null;
      if (moving.every((id) => state.groups[id].folderId === over.id)) return null;
      return { kind: 'apply', label, fn: (s) => moveGroups(s, moving, over.id, 0), reorders: false };
    case 'unfiled':
      if (moving.every((id) => state.groups[id].folderId === null)) return null;
      return { kind: 'apply', label, fn: (s) => moveGroups(s, moving, null, 0), reorders: false };
    case 'folderRoot':
      return null;
    case 'groupListEnd':
      return { kind: 'apply', label, fn: (s) => moveGroups(s, moving, over.folderId), reorders: true };
    case 'group': {
      const target = state.groups[over.id];
      if (!target || moving.includes(target.id)) return null;
      if (position === 'inside') {
        return {
          kind: 'apply',
          label: t('opMerge', 'Merge into $1', [target.title || t('untitled', 'Untitled')]),
          fn: (s) => mergeGroups(s, target.id, moving),
          reorders: false,
        };
      }
      const set = new Set(moving);
      const siblings = groupsInFolder(state, target.folderId).filter((g) => !set.has(g.id));
      const i = siblings.findIndex((g) => g.id === target.id) + (position === 'after' ? 1 : 0);
      return { kind: 'apply', label, fn: (s) => moveGroups(s, moving, target.folderId, i), reorders: true };
    }
    default:
      return null;
  }
}

function resolveTabs(ids: Id[], over: DropData, position: DropPosition, state: LibraryState, makeId: () => Id): DropAction {
  const n = ids.length;
  const label = n === 1 ? t('opMoveTab', 'Move tab') : t('opMoveTabs', 'Move $1 tabs', [n]);
  const toNewGroup = (folderId: Id | null, index?: number): DropAction => {
    const gid = makeId();
    return {
      kind: 'apply',
      label: n === 1 ? t('opNewGroupFromTab', 'Move tab to a new group') : t('opNewGroupFromTabs', 'Move $1 tabs to a new group', [n]),
      fn: (s) => createGroupFromTabs(s, ids, { id: gid, folderId, index: index ?? 0 }),
      reorders: false,
      newGroupId: gid,
    };
  };
  switch (over.type) {
    case 'tab': {
      if (ids.includes(over.id)) return null;
      const group = state.groups[over.groupId];
      if (!group) return null;
      const set = new Set(ids);
      const rest = group.tabs.filter((tb) => !set.has(tb.id));
      const i = rest.findIndex((tb) => tb.id === over.id) + (position === 'after' ? 1 : 0);
      return { kind: 'apply', label, fn: (s) => moveTabs(s, ids, group.id, i), reorders: true };
    }
    case 'group': {
      const group = state.groups[over.id];
      if (!group) return null;
      if (ids.every((id) => group.tabs.some((tb) => tb.id === id))) return null; // already there; dropped on its own card
      return { kind: 'apply', label, fn: (s) => moveTabs(s, ids, group.id), reorders: false };
    }
    case 'folder':
      return state.folders[over.id] ? toNewGroup(over.id) : null;
    case 'unfiled':
      return toNewGroup(null);
    case 'newGroup':
      return toNewGroup(over.folderId);
    case 'groupListEnd':
      return toNewGroup(over.folderId, Number.MAX_SAFE_INTEGER);
    default:
      return null;
  }
}

function resolveLive(active: Extract<DragData, { type: 'liveTab' | 'liveGroup' | 'liveWindow' }>, over: DropData, position: DropPosition, state: LibraryState): DropAction {
  switch (over.type) {
    case 'tab': {
      const group = state.groups[over.groupId];
      if (!group) return null;
      const i = group.tabs.findIndex((tb) => tb.id === over.id) + (position === 'after' ? 1 : 0);
      return { kind: 'live', source: active, dest: { type: 'group', groupId: group.id, index: i } };
    }
    case 'group':
      return state.groups[over.id] ? { kind: 'live', source: active, dest: { type: 'group', groupId: over.id } } : null;
    case 'folder':
      return state.folders[over.id] ? { kind: 'live', source: active, dest: { type: 'newGroup', folderId: over.id, index: 0 } } : null;
    case 'unfiled':
      return { kind: 'live', source: active, dest: { type: 'newGroup', folderId: null, index: 0 } };
    case 'newGroup':
      return { kind: 'live', source: active, dest: { type: 'newGroup', folderId: over.folderId, index: 0 } };
    case 'groupListEnd':
      return { kind: 'live', source: active, dest: { type: 'newGroup', folderId: over.folderId } };
    default:
      return null;
  }
}
