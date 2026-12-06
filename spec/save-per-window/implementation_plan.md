---
status: approved
---

# Save each window as its own group

When a save takes tabs from more than one window, Tabula Rasa puts them all in one group, so "Save all windows" on 848 tabs gives one 848-tab group and the window boundaries are lost. Add a Saving setting, "Save each window as its own group", that is on by default: a save that spans several windows creates one group per window.

**Related documents**

- [Tabula Rasa requirements](../tabula-rasa/requirements.md)
- [Optional saving of incognito tabs](../incognito-save-option/implementation_plan.md)

## User Review Required

> [!IMPORTANT]
> The setting is on by default, so after an update every save that spans several windows (the "all windows" action from the toolbar popup, the dashboard and the right-click menu, and agent saves of tabs from several windows) makes one group per window instead of one group. Turn the setting off to get the single group back. Saves from one window are unchanged.

> [!NOTE]
> Each group is titled `<usual title> – Window <n>`, for example "Dec 5, 2026, 09:07 AM – Window 2". The number counts only windows that contributed tabs, in the order Chrome lists the windows. When a save has its own title (an agent or the dashboard supplied one), that title replaces the date in the same pattern.

> [!NOTE]
> Auto-sort rules still apply, inside each window: a window whose tabs match two rules makes two groups, both titled with that window's number. The destination folder, when one was chosen for the save, applies to every window's groups.

> [!NOTE]
> Saving into an existing group (the "add to this group" case) is not split: all the tabs go into the group you chose. Duplicate rejection still works across windows, so a page open in two windows is saved once, in the first window's group.

> [!NOTE]
> Window membership is not stored with a saved tab, so groups already saved can't be split by window afterward. Only saves made after this change are affected.

> [!NOTE]
> With the incognito setting (see the related plan) turned on, incognito tabs from every window still go into the single "Incognito – <date>" group. Whichever of the two changes is built second needs a small adjustment in `saveTabs` to fit the other.

## Open Questions

None at this time.

## Proposed Changes

### Setting

#### [MODIFY] `src/core/settings.ts`
- [x] **TASK-1:** Add `groupByWindow: boolean` to `Settings`, `true` in `DEFAULT_SETTINGS`, and normalize it the way the other boolean settings are, so a stored non-boolean falls back to `true`.

### Saving

#### [MODIFY] `src/background/save.ts`
- [x] **TASK-2:** Add a helper `splitByWindow(keep)` that returns the kept tabs grouped by `tab.windowId`, in order of first appearance. Tabs without a `windowId` form one group of their own.
- [x] **TASK-3:** In `saveTabs`, when `opts.targetGroupId` is not set, `settings.groupByWindow` is true and `splitByWindow` returns more than one window, run `bucketByRules` for each window and create its groups in the same single "Save tabs" change, titling them `<title> – Window <n>` (`n` from 1, counting only windows with tabs). With one window, or the setting off, behave exactly as before. `SaveResult.groupIds` lists every group created, in window order.

### Settings page

#### [MODIFY] `src/ui/views/SettingsView.tsx`
- [x] **TASK-4:** In `savingRows`, add a toggle row "Save each window as its own group", next to the other save toggles, with a hint: "When a save takes tabs from several windows, each window becomes its own group."

#### [MODIFY] `public/_locales/en/messages.json`
- [x] **TASK-5:** Add the setting label and hint, and a message for the group title (`$1 – Window $2`), plus any matching keys the string catalogue check requires.

### Tests

#### [MODIFY] `src/background/__tests__/save.test.ts`
- [x] **TASK-6:** Add cases for: two windows making two groups titled "… – Window 1" and "… – Window 2" in one undoable change; one window unchanged; the setting off making one group; a custom `title` used in the pattern; `targetGroupId` not split; auto-sort rules applied inside each window; a duplicate across windows saved once; windows that contribute no eligible tabs not counted in the numbering.

#### [MODIFY] `src/core/__tests__/settings.test.ts`
- [x] **TASK-7:** Add a case that the default is `true`, `false` is kept, and an invalid stored value falls back to `true`.

#### [MODIFY] `src/ui/views/__tests__/SettingsView.test.tsx`
- [ ] **TASK-8:** Add a case that the toggle shows its stored state and saves a change.

## Verification Plan

### Automated Tests

The Vitest cases in TASK-6 to TASK-8 run in CI (`.github/workflows/ci.yml`). They verify:

1. A save spanning two windows makes two groups, one per window, titled with the window number.
2. A save from one window, with the setting off, or into an existing group, is unchanged.
3. Auto-sort, folder choice and duplicate rejection behave as described above.
4. A stored bad value falls back to `true`.
5. The Settings toggle shows and saves its value.

Also run the full unit suite, typecheck, lint, `npm run i18n:check`, the build and `npm run e2e` as a regression check.

### Manual Verification

1. Load the built extension unpacked. Open two windows with a few pages each.
2. Press "Save all windows" in the popup. Two groups appear, "… – Window 1" and "… – Window 2", each holding its own window's tabs.
3. Undo once ("Save tabs"): both groups go away together.
4. In Settings, turn off "Save each window as its own group", save all windows again: one group with every tab, as before.
5. Turn it back on and save from a single window: one group, with no "Window" suffix.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The control reuses the Settings page's existing toggle rows.
