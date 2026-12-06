# Walkthrough: Duplicate saved tabs, and a "New group" button

Saved tabs can now be duplicated one at a time or several at once, and the group list has a visible "New group" button. Creating an empty group already worked, but only from the Ctrl+K palette, a folder's right-click menu and an empty folder's placeholder.

## What Was Implemented

### 1. Duplicate
- **`src/core/ops.ts`**: `duplicateTabs(state, tabIds, newIds)` inserts a copy of each tab directly after its original in the same group. The caller supplies the new ids, so the operation stays pure. Copies keep the title, link, icon and pinned/native-group details but not the star. It works in locked groups. Unknown ids are ignored, and the same state object comes back when nothing is copied.
- **`src/ui/library/actions.ts`**: `actions.duplicateTabs(ids)` runs it as one undoable change with a toast, and clears the selection.
- **`src/ui/library/TabRow.tsx`**: a "Duplicate" item in the tab menu ("Duplicate $1 tabs" for a selection) and a `D` key on a focused row.
- **`src/ui/dashboard/ActionBar.tsx`**: a Duplicate button for tab selections (not for group selections).
- **`src/ui/dashboard/ShortcutsHelp.tsx`**: lists `D`.

### 2. New group button
- **`src/ui/library/GroupList.tsx`**: `NewGroupButton`, in the breadcrumb row beside "New subfolder" and in the heading row of All groups and Unfiled. It reuses `actions.createGroup`, so the title opens for editing. It is hidden in Starred and while searching.

### 3. Strings and docs
- `public/_locales/en/messages.json` regenerated with `npm run i18n`; CHANGELOG entries added under Unreleased.

## Verification & Test Results

### Automated Tests
- `ops.test.ts` "duplicating tabs" (5 tests: placement, several tabs across groups, star dropped and other details kept, locked group, no-op cases): **Passed**
- `src/ui/__tests__/duplicate.test.tsx` (10 tests: menu, `D` key, selection bar, multi-select menu label, no button for group selections, New group in a folder, in All groups and Unfiled, hidden in Starred and while searching): **Passed**
- The ops tests passed on first run because the operation was written alongside them; the UI tests were run against missing features first and failed as expected.

### Regression Testing
- `npm run typecheck`, `lint`, `i18n:check`, `build`: **Passed**
- `npm test`: 852 passed, 8 skipped
- `npm run e2e`: 41 passed, 3 skipped

## Manual Verification
Not done in a real browser. Steps:
1. Right-click a saved tab, choose Duplicate. The copy appears under it; Undo in the toast removes it.
2. Select three tabs across two groups and press Duplicate in the selection bar. Each copy sits under its own original; one Undo removes all three.
3. Duplicate a tab in a locked group; it works.
4. Click New group with a folder open, then in All groups. The group appears with an editable title, in the folder or Unfiled.
5. Star a tab and duplicate it; the copy isn't starred.

## Follow-ups
- Duplicating a whole group isn't included.
- The plan named `src/ui/library/__tests__/` for the UI tests; they live in `src/ui/__tests__/` with the other UI tests. The button uses a new "New group" string rather than "New empty group".
