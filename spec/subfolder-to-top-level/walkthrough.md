# Walkthrough: Drop a sub-folder back to the top level between folders

A folder dropped on a line between folders in the Folders pane now lands at the level of that line. A line between two top-level folders puts it at the top level, and a line between or after the rows of a sub-folder list puts it in that list. Holding a folder over another folder still nests it, moving sideways while dragging still nests or un-nests one level, and a folder dropped back on its own spot stays where it was.

## What Was Implemented

### 1. Drag and drop

- **`src/ui/dnd/resolve.ts`**: `projectFolder` now starts the projected depth from the depth of the row above the drop line (0 when there is none) instead of the dragged folder's own depth. When the line is the folder's own current spot, it still starts from the folder's own depth, so a drop back in place changes nothing. The horizontal offset and the clamp to what the gap allows are unchanged. The doc comments of `projectFolder` and `resolveDrop` describe the new starting level. The drop line's indent comes from the same function, so it shows the new level while dragging.

### 2. Spec

- **`spec/tabula-rasa/design.md`**: decision 2 now says that the projected depth starts from the level of the gap.

### 3. Tests

- **`e2e/subfolder-to-top-level.spec.ts`** (browser): drags a sub-folder straight onto the line between two top-level folders and checks the line's level while held, the tree after the drop, and undo; drops a top-level folder between two sub-folders; and moves one indent right on the top-level line to check that the sideways gesture still nests.
- **`src/ui/__tests__/resolve.test.ts`** (unit): seven new cases for the starting level of a drop line: between and below top-level folders, between sub-folders, right after the last sub-folder of a list, between a folder and its first sub-folder, sideways moves from the gap's level, and drops back on a folder's own spot.

## Verification & Test Results

### Automated Tests

- With only the new browser test committed, CI's browser run **failed** its first test on the current code: the drop line between the two top-level folders showed the sub-folder level (`data-drop-depth` 1 instead of 0). The other two new browser tests passed, as they cover behaviour that already worked.
- Three of the seven new unit cases **failed** on the current code (a sub-folder between or below top-level folders nested in the folder above, and a folder right after the last sub-folder of a list went to the top level), and all **passed** with the fix.
- With the fix, CI's browser run **passed** all three new browser tests. In its first attempt, two of the earlier sub-folder group drop tests failed once and passed on retry; they drag groups, not folders, so they don't use the changed code. A re-run of the same commit passed both on the first try.
- Unit suite (`npm test`): 504 tests in 46 files, **Passed**. Typecheck, lint, string catalogue check and build: **Passed**.

### Regression Testing

- All the existing folder projection unit tests passed unchanged, including nesting and un-nesting by sideways moves, the depth clamp, collapsed folders and the refusal to move a folder under its own sub-folder.
- All the other browser tests passed in CI except the 20,000-tab performance test, which failed its time budget in some runs on this branch, including the run on the plan-only commit before any code changed. It is a known timing flake near its limit and unrelated to this change.

## Manual Verification

1. Load `dist/` unpacked in Chrome and open the dashboard.
2. Make two top-level folders A and B and a folder C with two sub-folders. Expand C.
3. Drag C's first sub-folder straight up onto the line between A and B: the line shows at the top level, and on release the folder sits between A and B at the top level.
4. Drag A onto the line between C's sub-folders: the line is indented, and A becomes a sub-folder of C.
5. Hold a folder over B's row: B highlights, and on release the folder nests in B.
6. Pick a sub-folder up and drop it back on its own spot: nothing changes.

## Follow-ups

- No sandbox browser was available while building this, so the browser checks ran only in CI.
- The 20,000-tab performance test keeps failing its time budget now and then in CI; it may need more headroom or a steadier measure.
