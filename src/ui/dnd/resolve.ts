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

export function resolveDrop(active: DragData, over: DropData, position: DropPosition, state: LibraryState, makeId: () => Id = newId): DropAction {
  switch (active.type) {
    case 'folder':
      return resolveFolder(active.id, over, position, state);
    case 'group':
      return resolveGroups(active.ids.length ? active.ids : [active.id], over, position, state);
    case 'tab':
      return resolveTabs(active.ids.length ? active.ids : [active.id], over, position, state, makeId);
    default:
      return resolveLive(active, over, position, state);
  }
}

function resolveFolder(id: Id, over: DropData, position: DropPosition, state: LibraryState): DropAction {
  const folder = state.folders[id];
  if (!folder) return null;
  if (over.type === 'folderRoot') {
    return { kind: 'apply', label: t('opMoveFolder', 'Move folder'), fn: (s) => moveFolder(s, id, null), reorders: false };
  }
  if (over.type !== 'folder') return null;
  const target = state.folders[over.id];
  if (!target) return null;
  if (over.id === id) return null;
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
