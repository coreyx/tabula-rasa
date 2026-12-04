# Findings: A tab group can't be dropped onto a sub-folder

## Problem

In the Folders pane, dragging a tab group onto a sub-folder (a folder shown under its expanded parent) does nothing: the sub-folder row doesn't highlight while the group hovers over it, and releasing the group there doesn't move it. Dragging the same group onto a top-level folder highlights the row and moves the group.

## Investigation

- Read the drop pipeline: `resolveDrop` (`src/ui/dnd/resolve.ts`), `accepts` and `priority` (`src/ui/dnd/types.ts`), and the pointer collision check in `src/ui/dnd/DndProvider.tsx`. None of them treats a nested folder differently from a top-level one.
- Found a second drop target for the same folder: when a folder is open, the group list header shows its sub-folders as chips (`SubfolderChip`, `src/ui/library/GroupList.tsx:189`), and each chip registers with `useDragItem({ type: 'folder', id }, { type: 'folder', id })`, exactly like the folder's row in the Folders pane (`src/ui/library/Sidebar.tsx:185`).
- `useDragItem` derives the drag-and-drop library's element ids from that data alone (`DndProvider.tsx:101-102`), so the chip and the row register under the same ids (`folder:<id>` and `drop-folder:<id>`). The library keeps one element per id: the element registered last replaces the earlier one, and when an element unmounts it removes the entry if it is still the one registered (`@dnd-kit/core`, `RegisterDroppable` and `UnregisterDroppable` in its reducer).
- Reproduced in real Chromium in CI with a probe test that drags a group onto the folder pane while watching which elements highlight. The library had a top-level folder (Work) with one sub-folder (Sub):

  | Case | Highlight on hover | Group moved |
  |---|---|---|
  | All groups open, drop on Sub's row | Sub's row | Yes |
  | Work open, drop on Sub's row | None | No |
  | Work opened, then Home opened, drop on Sub's row | None | No |
  | Work open, drop on the Unfiled row | None | No |

  A top-level folder in the same setup always worked, because a top-level folder never appears as a chip (the All groups, Unfiled and Starred views have no chips).
- The last case pointed to the same pattern elsewhere: the All groups, Unfiled and Starred rows all call `useDropZone({ type: 'unfiled' })` (`Sidebar.tsx:141`), but only the Unfiled row attaches it to an element. The Starred row registers last, with no element, so the Unfiled row has no drop target. A group card's tab list does the same with the card's own drop data (`useDropZone({ type: 'group', id })`, `src/ui/library/GroupCard.tsx:228`).

## Root Cause(s)

1. **Drop targets are identified by what they stand for, not by the element** (`src/ui/dnd/DndProvider.tsx:101-102`, and `useDropZone` at `:131`). Two elements for the same folder share one id, so only one of them can be a drop target at a time.
2. **The sub-folder chip takes over the sub-folder's row.** Opening the parent folder mounts the chips after the Folders pane rows, so each chip replaces its row's registration: hovering the row finds no target, so nothing highlights and the drop is ignored. Leaving the parent unmounts the chips, which removes the shared entry altogether, so the row stays dead until it is re-rendered from scratch (for example by collapsing and expanding its parent).
3. **The highlight is keyed the same way** (`DndProvider.tsx:75` and `:197`): it is looked up by the drop data's key, so even with two live targets both elements would light up together.
4. **Same cause, other symptoms:** the Unfiled row never accepts a drop, because the Starred row's empty registration replaces it, and a group card's tab list can take over the card's registration after the card is collapsed and expanded (read from the code, not reproduced).

```mermaid
sequenceDiagram
  participant Row as Sub row (Folders pane)
  participant Chip as Sub chip (group list)
  participant Lib as Drag-and-drop registry
  Row->>Lib: register drop-folder:sub
  Note over Chip: Work is opened
  Chip->>Lib: register drop-folder:sub (replaces the row)
  Note over Row,Lib: Hover over the row: no target found
  Note over Chip: Home is opened
  Chip->>Lib: unregister drop-folder:sub (entry removed)
  Note over Row,Lib: The row still has no target
```

## Recommended Fix

Give every element its own drag-and-drop id, made from its drag or drop key plus a per-element suffix (React's `useId`), so any number of elements can stand for the same folder or group. Key the drop highlight by that per-element id, so only the element under the pointer lights up. Register the Unfiled drop zone only on the Unfiled row. Add a browser test that drops a group onto a sub-folder with its parent open and after leaving the parent, and onto the Unfiled row.
