---
status: approved
---

# Rename a folder from its own heading

While a folder is open, its name at the top of the group list becomes editable in place: double-click the name, or press the small pencil button beside it, type, and press Enter. Today a double-click on that heading only opens the editor in the folder tree, which may be scrolled away, inside a collapsed parent, or, in the side panel, not shown at all, so the rename silently does nothing there. The change reuses the existing folder rename action.

**Related documents**

- [Tabula Rasa requirements](../tabula-rasa/requirements.md) (REQ-5, REQ-17, REQ-25, REQ-27)

## User Review Required

> [!NOTE]
> How it works:
>
> - The open folder's name in the heading gets a pencil button labelled "Rename folder" (screen readers hear "Rename" and the folder's name). It is always visible but muted, and turns full strength on hover and focus, so it works without a mouse hover and in the side panel.
> - Double-clicking the name, or pressing the pencil, turns the name into a text box in the same place, with the whole name selected. Enter or clicking away saves, Esc cancels. A blank name, or the same name, leaves the folder as it was. The rename can be undone like any other.
> - The folder tree keeps all its current ways to rename (double-click, F2, Enter with Alt, the menus). Renaming from the heading edits only the heading, not the tree row as well.
> - Parent folders in the path stay links that open them, and the All groups, Starred and Unfiled views have no pencil, since they aren't folders.
> - This works the same in the full dashboard and in the side panel.

## Open Questions

None at this time.

## Proposed Changes

### Folder heading

#### [MODIFY] `src/ui/library/context.tsx`

- [x] **TASK-1:** Add `{ kind: 'folderHeading'; id: Id }` to `EditTarget`, so the heading has its own editor and a rename started there never opens the tree row's editor too.

#### [MODIFY] `src/ui/library/GroupList.tsx`

- [x] **TASK-2:** In `Breadcrumb`, make the current folder's name editable in place.
  - The last crumb becomes `<h2 className="crumb-current" tabIndex={-1}>`, so `InlineEdit` hands focus back to the heading after Enter or Esc.
  - Not editing: the name, with `onDoubleClick` setting `{ kind: 'folderHeading', id }` and the existing "Double-click to rename" tooltip, followed by an `IconButton` with the `edit` icon, class `crumb-rename`, `aria-label` "Rename $1" and tooltip "Rename folder", which sets the same edit target.
  - Editing: an `InlineEdit` with `ariaLabel` "Folder name" and class `crumb-edit`, committing through the existing `actions.renameFolder(id, value)` and clearing the edit target on commit and cancel.
  - The parent crumbs, the special views and the subfolder chips are unchanged.

### Styles and strings

#### [MODIFY] `src/ui/styles/app.css`

- [ ] **TASK-3:** Style the heading editor and the pencil button.
  - `.crumbs .crumb-edit` inherits the heading's font and weight, is at least 12 characters wide and at most the column's width, so long names don't push the page sideways in the narrow side panel.
  - `.crumbs .crumb-rename` is a small icon button in the muted text colour, full colour on hover and on focus-visible.

#### [MODIFY] `public/_locales/en/messages.json`

- [ ] **TASK-4:** Add the new strings ("Rename $1" for the button's accessible name and "Rename folder" for its tooltip) through the project's string script, so `npm run i18n:check` passes.

### Tests

#### [NEW] `src/ui/__tests__/folderheading.test.tsx`

- [ ] **TASK-5:** Component tests on `GroupList` inside `LibraryShell` with a folder open, for the dashboard and side panel surfaces.
  - Double-clicking the heading shows a "Folder name" text box holding the folder's name; typing a new name and Enter saves it to the store and shows it in the heading.
  - The pencil button opens the same editor.
  - Esc keeps the old name; a blank name keeps the old name.
  - Special views show no pencil button.

#### [NEW] `e2e/folder-heading-rename.spec.ts`

- [ ] **TASK-6:** Browser test in real Chromium, run by CI's end-to-end job.
  - Dashboard: open a nested folder whose parent is collapsed in the tree, double-click the heading, rename it, and check the heading and the folder tree both show the new name, and that it is still there after a reload.
  - Dashboard: rename again with the pencil button, and check Esc cancels.
  - Side panel: pick the folder in the folder picker, rename it with the pencil button, and check the heading and the picker both show the new name.
  - Waits for the "Folder name" text box to have focus before typing, since the editor takes focus on the next animation frame.

#### [MODIFY] `e2e/library.spec.ts`

- [ ] **TASK-7:** Fix the flaky "rename a folder by double-click and by F2" test. The editor takes focus on the next animation frame, so the test's keystrokes can arrive before it does and land on the focused tree row, where letters like M are shortcuts (M opens the move picker). Wait for the "Folder name" text box to be focused before selecting and typing, after both the double-click and F2.

## Verification Plan

### Automated Tests

The project already has a component test suite (Vitest with Testing Library) and Playwright browser tests against the built extension, so the checks live there rather than in a scratch script. They verify:

1. Double-clicking the open folder's heading, or pressing its pencil button, edits the name in place, and Enter saves it through the existing rename action.
2. Esc, a blank name and an unchanged name leave the folder's name as it was.
3. The new name shows in the heading, in the folder tree or side panel picker, and survives a reload.
4. It works for a folder whose parent is collapsed in the tree, and in the side panel, where there is no tree.
5. The existing folder rename test passes reliably.

Also run the full unit suite, typecheck, lint, the string catalogue check and the build, and confirm CI's browser tests pass.

### Manual Verification

1. Load the built extension unpacked, open the dashboard and open a folder in the tree.
2. Double-click the folder's name at the top of the list. It turns into a text box with the name selected. Type a new name and press Enter: the heading and the tree both show it.
3. Press the pencil button beside the name, type something, then press Esc: the old name stays.
4. Press Undo: the folder goes back to the name it had before step 2's rename.
5. Collapse the folder's parent in the tree, then rename from the heading again: it works without the tree row showing.
6. Open the side panel, pick the folder in the folder picker, and rename it with the pencil button: the heading and the picker show the new name.
7. Repeat in the dark look and check the pencil button and text box are readable.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The pencil button reuses the app's existing icon button and edit icon, and the text box reuses the existing inline editor.
