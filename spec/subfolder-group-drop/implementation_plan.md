---
status: approved
---

# Sub-folders accept dropped tab groups

Make a sub-folder in the Folders pane behave like a top-level folder when a tab group is dragged onto it: it highlights while the group hovers and takes the group on drop, whether or not its parent folder is open. The fix gives every drag-and-drop element its own id, so the sub-folder chips in the group list no longer take over the Folders pane rows that stand for the same folders.

**Related documents**

- [Investigation findings](../../investigations/subfolder-group-drop/findings.md)
- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!IMPORTANT]
> The same change also makes the Unfiled row in the Folders pane accept dropped groups and tabs, which it doesn't today for the same reason (see the findings). It's included because the fix can't repair one without the other, and the browser test covers it.

> [!NOTE]
> Nothing changes in how anything looks. Sub-folder chips in the group list stay drop targets, and only the element under the pointer highlights, so a row and its chip never light up together.

## Open Questions

None at this time.

## Proposed Changes

### Regression tests

#### [NEW] `e2e/subfolder-drop.spec.ts`

- [x] **TASK-1:** Browser test of dropping a group onto a sub-folder.
  - Seeds a library with a top-level folder that has one sub-folder, a second top-level folder, and groups in both top-level folders.
  - With the parent folder open (so its sub-folder chip shows in the group list): drags a group by its handle over the sub-folder's row in the Folders pane, checks that the row has the `drop-inside` highlight and that the chip doesn't, drops it, and checks that the group is now in the sub-folder. Undo puts it back.
  - After opening the parent folder and then another folder: drags a group onto the sub-folder's row and checks that it moves.
  - Drops a group onto the sub-folder's chip in the group list and checks that it moves (the chip keeps working).
  - With a folder open, drops a group onto the Unfiled row and checks that it moves to Unfiled.
  - Committed and run in CI before the fix, so its failure on the current code is on record.

#### [NEW] `src/ui/__tests__/dnd-ids.test.tsx`

- [ ] **TASK-2:** Unit test that two elements standing for the same folder are both drop targets.
  - Renders two components that call `useDragItem({ type: 'folder', id: 'f' }, { type: 'folder', id: 'f' })` inside `DndProvider`, and reads the registered drop targets with `useDndContext()`.
  - Checks that both are registered under different ids, and that unmounting one leaves the other registered.

### Drag and drop

#### [MODIFY] `src/ui/dnd/DndProvider.tsx`

- [ ] **TASK-3:** Give each element its own drag-and-drop id and key the highlight by it.
  - `useDragItem` and `useDropZone` build their draggable and droppable ids from `dragKey`/`dropKey` plus a per-element suffix from React's `useId()` (for example `drop-folder:sub#r3`), so elements with the same drag or drop data never share an id.
  - The indicator store records the id of the droppable under the pointer (`e.over.id`) instead of `dropKey(target.data)`. `useDropIndicator` and `useDropDepth` take that droppable id, and `useDragItem` and `useDropZone` pass their own, so only the hovered element shows the highlight or the nesting line.
  - `useDragItem` returns the projected drop depth alongside `indicator`, so callers no longer rebuild the key from drop data.
  - Update the file's doc comments to say that ids are per element and that drop data, not the id, says what an element stands for.

### Folders pane

#### [MODIFY] `src/ui/library/Sidebar.tsx`

- [ ] **TASK-4:** Use the new hook results and register the Unfiled drop zone only on the Unfiled row.
  - `FolderRow` reads the drop depth from `useDragItem` instead of calling `useDropDepth` with the folder's drop data.
  - `SpecialRow` calls `useDropZone({ type: 'unfiled' })` only for the Unfiled row (moved into a small `UnfiledRow` wrapper or a conditional child), so the All groups and Starred rows register no drop target.

## Verification Plan

### Automated Tests

The regression test lives in `e2e/` with the other browser tests, since the bug only shows with real pointer drags and layout. It verifies:

1. A group dragged over a sub-folder's row, with the parent folder open, highlights that row (and not the chip) and moves into the sub-folder on drop; undo restores it.
2. The sub-folder's row still takes a drop after the parent folder has been opened and left.
3. The sub-folder chip in the group list still takes a drop.
4. The Unfiled row takes a drop.

The unit test checks that two elements with the same drop data both stay registered. Also run the existing unit suite, typecheck, lint, string catalogue check and build, and confirm all browser tests pass in CI, including the existing folder drag, nesting and keyboard tests.

### Manual Verification

1. Load the built extension unpacked and open the dashboard.
2. Make a folder, then a sub-folder inside it from the folder's menu (New subfolder). Expand the parent so the sub-folder shows in the Folders pane.
3. Open the parent folder. Drag a tab group by its handle over the sub-folder's row: the row highlights. Drop it: the group moves to the sub-folder, and the toast offers Undo.
4. Open a different folder and drag a group onto the sub-folder's row again: it highlights and takes the group.
5. Open the parent folder and drop a group onto the sub-folder's chip above the group list: the group moves.
6. Drag a group onto the Unfiled row: it highlights and the group moves to Unfiled.
7. Drag a folder up, down and sideways in the Folders pane to check that reordering and nesting still show their drop lines and work.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The change restores existing highlights and adds no visual design.
