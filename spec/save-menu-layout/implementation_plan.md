---
status: approved
---

# Toolbar save menu opens at its full width

Make the toolbar popup open at its designed 360px width, so the three save buttons have room for their labels instead of overlapping. The fix is one CSS rule; a browser test opens the real popup to guard it.

**Related documents**

- [Investigation findings](../../investigations/save-menu-layout/findings.md)
- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!NOTE]
> The popup will always open 360px wide, as it was styled to. Nothing else in it changes: the same buttons, search box and starred list, in the same order and looks.

## Open Questions

None at this time.

## Proposed Changes

### Regression test

#### [NEW] `e2e/save-menu.spec.ts`

- [x] **TASK-1:** Browser test of the real toolbar popup.
  - Seeds a library with a starred group and sets the toolbar click to the popup, in the bold light and minimal dark looks.
  - Opens the popup from the service worker with `chrome.action.openPopup()`, then reads the popup's window from the dashboard through `chrome.extension.getViews({ type: 'popup' })`, since Playwright doesn't hand back the popup as a page.
  - Checks that the popup window and `.v-popup` are at least 360px wide and the page doesn't scroll sideways.
  - Checks that each save button, the three under Save all tabs and the five under More ways to save (opened first), keeps its label inside its border (`scrollWidth` within `clientWidth`), that no two buttons overlap, and that the three main ones sit on one row.
  - Checks that the header title stays on one line.
  - Committed and run in CI before the fix, so its failure on the current code is on record.

### Popup styles

#### [MODIFY] `src/ui/styles/views.css`

- [x] **TASK-2:** Remove `max-width: 100vw` from `.v-popup`, keeping `width: 360px`, with a short comment saying why a viewport-relative width can't be used in an action popup: Chrome sizes the popup window from its content, so `vw` units shrink the content to the window's small starting size.

## Verification Plan

### Automated Tests

The project already runs Playwright against the built extension in real Chromium, so the regression test lives in `e2e/` with the other browser tests rather than in a scratch script. It verifies:

1. The real toolbar popup opens at least 360px wide, in both looks.
2. Every save button's label fits inside its button, with no overlap between buttons.
3. The header title stays on one line and nothing scrolls sideways.

Also run the existing unit suite, typecheck, lint, string catalogue check and build, and confirm the CI workflow's browser tests pass.

### Manual Verification

1. Load the built extension unpacked and turn on "Show a menu with save options" in Settings.
2. Press the Tabula Rasa toolbar button. The menu opens 360px wide, with This tab, This window and All windows each on its own button and no text overlapping.
3. Open More ways to save: its five buttons sit in two columns with their labels inside.
4. Switch between the light and dark looks and repeat.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The change only restores the popup's existing width.
