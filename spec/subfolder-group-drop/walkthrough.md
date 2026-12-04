# Walkthrough: Sub-folders accept dropped tab groups

A tab group dragged onto a sub-folder in the Folders pane now highlights the sub-folder and moves into it, whether or not its parent folder is open. Every drag-and-drop element now has its own id, so the sub-folder chips above the group list no longer take over the Folders pane rows for the same folders. The Unfiled row, which had the same fault, now takes drops too.

## What Was Implemented

### 1. Drag and drop

- **`src/ui/dnd/DndProvider.tsx`**: `useDragItem` and `useDropZone` add a per-element suffix from React's `useId()` to their draggable and droppable ids, so two elements with the same drag or drop data never share an id. The drop highlight is keyed by the hovered element's own id (`e.over.id`) instead of its drop data, so a folder's row and its chip no longer light up together. `useDragItem` now also returns the projected drop depth for the element, and `useDropIndicator` and `useDropDepth` take a droppable id.

### 2. Folders pane

- **`src/ui/library/Sidebar.tsx`**: the folder row reads its drop depth from `useDragItem` (moved into the drag-and-drop commit, since that change needed it to compile). The Unfiled drop zone is registered by a new `UnfiledRow` wrapper only, so the All groups and Starred rows no longer register empty drop targets that replaced the Unfiled row's.

### 3. Tests

- **`e2e/subfolder-drop.spec.ts`** (browser): drags a group by its handle onto a sub-folder's row with the parent folder open, checks that only the row highlights and that the group moves, then undoes it; drops onto the row after the parent folder was opened and left; drops onto the sub-folder chip and checks that only the chip highlights; and drops onto the Unfiled row.
- **`src/ui/__tests__/dnd-ids.test.tsx`** (unit): two elements for the same folder are both registered as drop targets, and unmounting one leaves the other registered.

## Verification & Test Results

### Automated Tests

- With only the new browser test committed, CI's browser run **failed** all four of its tests on the current code: the sub-folder row didn't highlight with the parent open or after leaving it, the Unfiled row didn't highlight, and hovering the chip lit up the row too.
- The new unit test **failed** both of its checks on the current code (one drop target instead of two, and none after unmounting), and **passed** with the fix.
- With the fix, CI's browser run **passed** all 37 browser tests, including the four new ones, with no retries.
- Unit suite (`npm test`): 497 tests in 46 files, **Passed**. Typecheck, lint, string catalogue check and build: **Passed**.

### Regression Testing

- The existing drag and drop browser test (group onto another folder, then undo), the keyboard flows test, the drag handles test and the folder pane resize tests all passed in the same CI run.
- The existing unit tests for drop resolution, folder nesting and drag handles passed unchanged.

## Manual Verification

1. Load `dist/` unpacked in Chrome and open the dashboard.
2. Make a folder, then a sub-folder inside it from the folder's menu (New subfolder). Expand the parent so the sub-folder shows in the Folders pane.
3. Open the parent folder. Drag a tab group by its handle over the sub-folder's row: the row highlights and the chip above the group list doesn't. Drop it: the group moves to the sub-folder, and the toast offers Undo.
4. Open a different folder and drag a group onto the sub-folder's row again: it highlights and takes the group.
5. Open the parent folder and drop a group onto the sub-folder's chip: the group moves.
6. Drag a group onto the Unfiled row: it highlights and the group moves to Unfiled.
7. Drag a folder up, down and sideways in the Folders pane: reordering and nesting still show their drop lines and work.

## Follow-ups

- No sandbox browser was available while building this, so the browser checks ran only in CI. A look at the real dashboard on Windows is still worthwhile.
