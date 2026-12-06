# Walkthrough: Save each window as its own group

A save that takes tabs from several windows now makes one group per window, titled "<date> – Window 1", "<date> – Window 2" and so on, instead of one giant group. It is a new Saving setting, "Save each window as its own group", on by default.

## What Was Implemented

### 1. Setting
- **`src/core/settings.ts`**: new `groupByWindow` boolean, `true` in `DEFAULT_SETTINGS`. The existing normalizer already keeps a boolean and falls back to the default for any other type, so no extra code was needed.

### 2. Saving
- **`src/background/save.ts`**:
  - `splitByWindow(items)` groups kept tabs by `windowId` in order of first appearance; tabs with no window id stay together.
  - `saveTabs` slices the kept tabs by window when the setting is on and the save spans several windows, runs auto-sort inside each slice, and titles the groups `<title> – Window <n>`. The groups are created in the same single "Save tabs" change, so one undo removes them all. One window, the setting off, or saving into an existing group (`targetGroupId`) behaves as before.

### 3. Settings page and strings
- **`src/ui/views/SettingsView.tsx`**: a toggle row with a hint, next to "Close tabs after saving them".
- **`public/_locales/en/messages.json`**: `seGroupByWindow` and `seGroupByWindowH`.

### 4. Changelog
- **`CHANGELOG.md`**: entry under Unreleased, Changed.

### Difference from the plan
TASK-5 mentioned a localized message for the group title. Background code in this project has no string lookup (its notification texts are plain English), so the title suffix " – Window <n>" is written in `save.ts` the same way. Only the setting label and hint were added to the catalogue.

## Verification & Test Results

### Automated Tests
Vitest cases (the plan's verification), run on Windows:
- Two windows give two groups titled "… – Window 1" and "… – Window 2", with the right tabs, and one undo removes both: **Passed**
- One window keeps the plain title; setting off gives one group: **Passed**
- Dated default title gets the suffix: **Passed**
- `targetGroupId` is not split: **Passed**
- Auto-sort applies inside each window, and a window with nothing eligible takes no number: **Passed**
- A page open in two windows is saved once, in the first window's group: **Passed**
- `splitByWindow` order, tabs without a window, empty input: **Passed**
- Setting default `true`, stored `false` kept, non-boolean ignored: **Passed**
- Settings toggle shows checked and saves a change: **Passed**

### Regression Testing
- `npm test`: 66 files passed, 1 skipped; 808 tests passed, 8 skipped, 0 failed.
- `npm run typecheck`, `npm run lint`, `npm run i18n:check`, `npm run build`: **Passed**.
- `npm run e2e`: 40 passed, 3 skipped, **1 failed**: `e2e/library.spec.ts` "drag a group onto another folder, then undo". It failed once in the full run and once in 10 repeats of that test alone (9 of 10 passed). It fails on the click on the destination folder right after the drop, the same dnd-kit 50 ms click guard described in `investigations/subfolder-drop-flaky-e2e/findings.md`. The test doesn't save tabs or read this setting. I did not run it on `main` to confirm, so "already flaky" is the likely cause, not a proven one.

## Manual Verification
1. Load the built extension unpacked. Open two windows with a few pages each.
2. Press All windows in the toolbar menu. Two groups appear, "… – Window 1" and "… – Window 2", each holding its own window's tabs.
3. Undo once: both groups go away together.
4. In Settings, turn off "Save each window as its own group" and save all windows again: one group with every tab.
5. Turn it on and save from a single window: one group, no "Window" suffix.

Not yet run by hand in a real browser.

## Follow-ups
- The `library.spec.ts` drag test needs the same wait-after-drop fix as the sub-folder drop tests.
- The 848-tab group saved before this change can't be split by window. A split by topic through the MCP connector is pending, once the connector is on in Brave.
- `spec/incognito-save-option` (approved) also changes `saveTabs`; it should build on this branch once merged.
