import type { Id } from '../../core/model';

/** What is being dragged. `ids` holds the whole multi-selection when the dragged item is part of it. */
export type DragData =
  | { type: 'folder'; id: Id }
  | { type: 'group'; id: Id; ids: Id[] }
  | { type: 'tab'; id: Id; ids: Id[]; groupId: Id }
  | { type: 'liveTab'; tabId: number; tabIds: number[] }
  | { type: 'liveGroup'; groupId: number; windowId: number }
  | { type: 'liveWindow'; windowId: number };

/** Where it can land. */
export type DropData =
  | { type: 'folder'; id: Id }
  | { type: 'folderRoot' } // empty space at the end of the folder tree: top level
  | { type: 'unfiled' } // the "Unfiled" sidebar row
  | { type: 'group'; id: Id }
  | { type: 'tab'; id: Id; groupId: Id }
  | { type: 'newGroup'; folderId: Id | null } // "drop here to make a new group" zone
  | { type: 'groupListEnd'; folderId: Id | null }; // empty space below the last group

export type DropPosition = 'before' | 'after' | 'inside';

export interface DropTarget {
  data: DropData;
  position: DropPosition;
  /** Horizontal drag offset in pixels since the drag started; folders use it to project nesting depth. */
  dx?: number;
}

export const dragKey = (d: DragData): string => {
  switch (d.type) {
    case 'folder':
    case 'group':
    case 'tab':
      return `${d.type}:${d.id}`;
    case 'liveTab':
      return `liveTab:${d.tabId}`;
    case 'liveGroup':
      return `liveGroup:${d.groupId}`;
    case 'liveWindow':
      return `liveWindow:${d.windowId}`;
  }
};

export const dropKey = (d: DropData): string => {
  switch (d.type) {
    case 'folder':
    case 'group':
      return `drop-${d.type}:${d.id}`;
    case 'tab':
      return `drop-tab:${d.id}`;
    case 'folderRoot':
      return 'drop-folderRoot';
    case 'unfiled':
      return 'drop-unfiled';
    case 'newGroup':
      return `drop-newGroup:${d.folderId ?? 'root'}`;
    case 'groupListEnd':
      return `drop-groupListEnd:${d.folderId ?? 'root'}`;
  }
};

const isLive = (a: DragData) => a.type === 'liveTab' || a.type === 'liveGroup' || a.type === 'liveWindow';

/** Can `active` land on `over` at all? (Self-drops and folder cycles are handled by resolveDrop.) */
export function accepts(active: DragData, over: DropData): boolean {
  switch (active.type) {
    case 'folder':
      return over.type === 'folder' || over.type === 'folderRoot';
    case 'group':
      return over.type === 'folder' || over.type === 'folderRoot' || over.type === 'unfiled' || over.type === 'group' || over.type === 'groupListEnd';
    case 'tab':
      return over.type !== 'folderRoot';
    default:
      return isLive(active) && over.type !== 'folderRoot';
  }
}

/** Higher wins when several droppables are under the pointer. */
export function priority(over: DropData): number {
  switch (over.type) {
    case 'folder':
    case 'unfiled':
      return 5;
    case 'tab':
      return 4;
    case 'newGroup':
      return 3;
    case 'group':
      return 2;
    case 'groupListEnd':
    case 'folderRoot':
      return 1;
  }
}

/**
 * Where in the target the item would land, from the pointer's vertical position within the target's rect.
 * Folders and groups have three zones (before / inside / after) so reorder and "drop into" both work in one gesture.
 */
export function positionFor(active: DragData, over: DropData, y: number, rect: { top: number; height: number }): DropPosition {
  const f = rect.height > 0 ? (y - rect.top) / rect.height : 0.5;
  if (over.type === 'folder') {
    if (active.type !== 'folder') return 'inside';
    return f < 0.25 ? 'before' : f > 0.75 ? 'after' : 'inside';
  }
  if (over.type === 'group') {
    if (active.type === 'group') return f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'inside';
    return 'inside';
  }
  if (over.type === 'tab') return f < 0.5 ? 'before' : 'after';
  return 'inside';
}
