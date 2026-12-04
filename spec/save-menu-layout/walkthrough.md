# Walkthrough: Toolbar save menu opens at its full width

The toolbar save menu now opens at its designed 360px width, so the three save buttons under Save all tabs each have room for their label. A browser test opens the real popup to guard it.

## What Was Implemented

### 1. Popup width

- **`src/ui/styles/views.css`**: `.v-popup` no longer has `max-width: 100vw`. Chrome sizes an action popup's window from its content, starting from a small window, so the cap held the content at that starting width and the popup settled at about 150px. A comment beside the rule says why a viewport-relative width can't be used there.

### 2. Tests

- **`e2e/save-menu.spec.ts`** (browser): sets the toolbar click to the save menu, opens the real popup from the service worker, and measures its window from the dashboard through `chrome.extension.getViews`, in the bold light and minimal dark looks. It fails if the popup is under 360px wide, the header title wraps, anything scrolls sideways, or any save button's label, the three main ones or the five under More ways to save, spills out of its button or overlaps another.

## Verification & Test Results

### Automated Tests

- Unit suite (`npm test`): 463 tests in 41 files, **Passed**.
- Typecheck, lint, string catalogue check and build: **Passed**.
- With only the new test committed, CI's browser run **failed** it in both looks: the header title wrapped, and in the bold look This window and All windows were wider than their buttons. That is the reported bug.
- With the fix, CI's browser run **passed** both new tests and every existing one: 24 of 24.

### Regression Testing

- All existing browser tests (accessibility in both themes, keyboard flows, drag and drop, search, narrow side panel, dark mode refresh, `chrome://` restore, 20,000-tab performance) passed in the same CI run.
- The folder rename test failed twice in the first run with the fix, on a step in the dashboard that this change doesn't touch, and passed when the job was re-run. It has failed this way on `main` before, so it is a timing flake in that test.

## Manual Verification

1. Load `dist/` unpacked in Chrome and turn on "Show a menu with save options" in Settings.
2. Press the Tabula Rasa toolbar button. The menu opens 360px wide, with This tab, This window and All windows each on its own button and no text overlapping.
3. Open More ways to save: its five buttons sit in two columns with their labels inside.
4. Switch between the light and dark looks and repeat.

## Follow-ups

- The folder rename browser test is flaky: after a rename by double-click, the F2 rename sometimes doesn't take. It could get its own fix.
- No sandbox browser was available while building this, so the browser checks ran only in CI. A look at the real menu on Windows is still worthwhile.
