---
status: approved
---

# Drop a sub-folder back to the top level between folders

Make the drop line in the Folders pane place a folder at the level of the gap it sits in. A line between two top-level folders puts the folder at the top level, and a line between or after the rows of a sub-folder list puts it in that list. Holding a folder over another folder's row still nests it, and moving the pointer sideways while dragging still nests or un-nests it one level at a time, starting from the gap's level.

**Related documents**

- [Investigation findings](../../investigations/subfolder-to-top-level/findings.md)
- [Tabula Rasa design](../tabula-rasa/design.md)

## User Review Required

> [!IMPORTANT]
> The starting level now comes from the gap, not from the folder being dragged. So a top-level folder dropped on the line right below the last row of a sub-folder list joins that sub-folder list (with no sideways movement), and needs a move of about one indent to the left to stay at the top level there. The drop line's indent shows the level before release, as it does today.

> [!NOTE]
> A folder dropped back on its own current spot keeps its own level, so picking a folder up and putting it back still changes nothing. Dropping below the last folder still moves a folder to the top level, as today.

## Open Questions

None at this time.

## Proposed Changes

### Regression tests

#### [NEW] `e2e/subfolder-to-top-level.spec.ts`

- [ ] **TASK-1:** Browser test of dropping folders on the lines between folders.
  - Seeds a library with a top-level folder that has two sub-folders (expanded), and two more top-level folders.
  - Drags the first sub-folder by its handle, with no sideways movement, onto the line between the two other top-level folders (the bottom quarter of the upper one). While held, checks that the drop line on that row is at the top level (`data-drop-depth="0"`). After release, checks that the folder is a top-level row between those two folders. Undo puts it back.
  - Drags a top-level folder onto the line between the two sub-folders and checks that it becomes a sub-folder there.
  - Drags a sub-folder onto the line between the two other top-level folders while moving about one indent to the right, and checks that it nests in the folder above the line (the sideways gesture still works).
  - Committed and run in CI before the fix, so its failure on the current code is on record.

#### [MODIFY] `src/ui/__tests__/resolve.test.ts`

- [ ] **TASK-2:** Unit tests for the level a drop line starts from.
  - With a third top-level folder added to the sample library: a sub-folder dropped with no sideways movement on the line between two top-level folders, and below the last top-level folder, lands at the top level.
  - A folder dropped on the line between two sub-folders, or right after the last sub-folder of a list, lands in that sub-folder list.
  - On the line between a folder and its first sub-folder, the folder lands as that folder's first sub-folder.
  - Moving one indent right from the top-level line nests in the folder above; one indent left from a sub-folder line un-nests.
  - A folder dropped back on its own spot with no sideways movement is a no-op, including a sub-folder whose spot is between two top-level folders.
  - The existing folder projection tests stay as they are and keep passing.

### Drag and drop

#### [MODIFY] `src/ui/dnd/resolve.ts`

- [ ] **TASK-3:** Start the projected depth from the gap's level.
  - In `projectFolder`, the starting depth is the depth of the row above the line (0 when there is none). When the line is the folder's own current spot (the row above it is the row that sits above the folder now), the starting depth is the folder's own depth instead. The horizontal offset then adds or removes levels from there, and the existing clamp to what the gap allows stays, which also lifts the depth to the row below when that row is the first child of the row above.
  - Update the doc comments of `projectFolder` and `resolveDrop` to describe the gap-based starting level.
  - Update the folder tree sentence in `spec/tabula-rasa/design.md` (decision 2) to say that the projected depth starts from the level of the gap.

## Verification Plan

### Automated Tests

The regression test lives in `e2e/` with the other browser tests, since the bug shows with real pointer drags and the indented drop line. It verifies:

1. A sub-folder dropped with no sideways movement on the line between two top-level folders becomes a top-level folder there, and the line shows the top level while it is held.
2. A folder dropped on the line between two sub-folders becomes a sub-folder there.
3. Moving one indent right on the line between two top-level folders still nests the folder in the one above.

Also run the unit suite, typecheck, lint, string catalogue check and build, and confirm all browser tests pass in CI, including the earlier folder drag and sub-folder drop tests.

### Manual Verification

1. Load the built extension unpacked and open the dashboard.
2. Make two top-level folders A and B and a folder C with two sub-folders. Expand C.
3. Drag C's first sub-folder straight up onto the line between A and B: the line shows at the top level, and on release the folder sits between A and B at the top level.
4. Drag A onto the line between C's sub-folders: the line is indented, and A becomes a sub-folder of C.
5. Hold a folder over B's row: B highlights, and on release the folder nests in B.
6. Pick a sub-folder up and drop it back on its own spot: nothing changes.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The drop line keeps its look, and only its indent changes for the new levels.
