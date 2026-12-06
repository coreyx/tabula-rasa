---
status: approved
---

# Duplicate saved tabs, and a visible "New group" button

Two additions to the library. A **Duplicate** action copies one saved tab or a whole selection, placing each copy directly after its original in the same group. A **New group** button at the top of the group list makes creating an empty group discoverable; today it exists only in the Ctrl+K palette, a folder's right-click menu and an empty folder's placeholder.

**Related documents**

- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!IMPORTANT]
> Copies keep the original's title, link, icon and pinned/native-group info, but **not its star**. A duplicate starring itself would double every starred item in the popup and in Starred. Say so if you want stars copied.

> [!NOTE]
> Duplicating adds tabs, so it is allowed in a locked group (lock only guards deletion). The "reject duplicates" setting only applies when saving open tabs, so it does not stop this. One Undo reverses the whole duplicate.

> [!NOTE]
> Saved tabs only. Agent (MCP) access is unchanged: it already has `createGroup` and can add tabs, so no new agent operation is needed.

## Open Questions

None at this time.

## Proposed Changes

### Core operation

#### [MODIFY] `src/core/ops.ts`

- [x] **TASK-1:** Tests for `duplicateTabs`, written to fail first, in `src/core/__tests__/ops.test.ts`: one tab is copied right after its original with a new id; several tabs in one group each get their copy after their own original, in order; tabs from different groups are each copied inside their own group; the copy drops `starred` and keeps `title`, `url`, `favIconUrl`, `pinned` and `nativeGroup`; a locked group still accepts copies; unknown ids are ignored; an empty or all-unknown request returns the same state object; the source tabs and every other group are untouched; only the changed groups get a new `updatedAt`.
- [x] **TASK-2:** Add `duplicateTabs(state, tabIds, newIds)`. `newIds` is a map from original id to the fresh id of its copy, supplied by the caller so the operation stays pure and testable. It returns the new state.

### Actions

#### [MODIFY] `src/ui/library/actions.ts`

- [x] **TASK-3:** Tests in `src/ui/library/__tests__/actions.test.tsx`, written first: `duplicateTabs(ids)` adds the copies, shows a toast with Undo, and Undo removes them again; the label reads "Duplicate tab" for one and "Duplicate $1 tabs" for several; the selection is cleared afterwards.
- [x] **TASK-4:** Add `actions.duplicateTabs(ids)`, built with `newId()` per tab and `run(...)` so it is one undoable change. Add the `opDuplicateTab` / `opDuplicateTabs` labels.

### Tab menus

#### [MODIFY] `src/ui/library/TabRow.tsx` and `src/ui/dashboard/ActionBar.tsx`

- [x] **TASK-5:** Component tests, written first: the tab right-click menu has "Duplicate" for one tab and "Duplicate $1 tabs" when several are selected; the selection bar has a Duplicate button for tab selections and none for group selections; choosing either adds the copies.
- [x] **TASK-6:** Add the "Duplicate" item to `TabRow`'s menu (after "Move to a new group"), a `D` shortcut on a focused row (listed in the shortcuts help beside `M` and `S`), and a "Duplicate" button in `ActionBar` for tab selections.

### New group button

#### [MODIFY] `src/ui/library/GroupList.tsx`

- [ ] **TASK-7:** Component tests, written first: with a real folder open, the header has a "New group" button that creates an empty group in that folder and puts its title into edit mode; in All groups, Unfiled and Starred views it creates the group in Unfiled; the button is hidden in Starred (nothing can be filed there), and while searching.
- [ ] **TASK-8:** Add the "New group" button to `Breadcrumb` beside "New subfolder" (and to the heading row of the special views), wired to the existing `actions.createGroup(dropFolder)`. The label reuses the `newEmptyGroup` string.

### Strings and docs

#### [MODIFY] `public/_locales/en/messages.json`, `CHANGELOG.md`

- [ ] **TASK-9:** Run `npm run i18n` for the new strings; add the CHANGELOG entry under Unreleased → Added; run `npm run typecheck`, `lint`, `i18n:check`, `npm test` and `npm run e2e`.

## Verification Plan

### Automated Tests

The repo's vitest suites (a light-tier `scratch/` script would duplicate them): `ops.test.ts` (TASK-1), `actions.test.tsx` (TASK-3), the menu and action-bar tests (TASK-5) and the group-list tests (TASK-7). Each is written to fail before its change. Then the full `npm test`, typecheck, lint, i18n check and build, and `npm run e2e` for regressions in drag and drop and the library.

### Manual Verification

1. Open the dashboard, right-click a saved tab, choose Duplicate. A copy appears directly under it; Undo in the toast removes it.
2. Select three tabs across two groups, press **Duplicate** in the selection bar. Each copy sits under its own original; one Undo removes all three.
3. Duplicate a tab inside a locked group; it works.
4. Click **New group** with a folder open, then in All groups. The group appears, its title is editable, and it is in the folder or Unfiled as expected.
5. Star a tab and duplicate it; the copy is not starred.
