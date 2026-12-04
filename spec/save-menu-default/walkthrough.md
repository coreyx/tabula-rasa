# Walkthrough: Save menu as the default toolbar click

The toolbar button now opens the save menu by default instead of saving and closing every tab in the window. Installs with a stored toolbar choice keep it, and the welcome page describes the new default.

## What Was Implemented

### 1. Settings default
- **`src/core/settings.ts`**: `DEFAULT_SETTINGS.toolbarAction` is now `'popup'`. A stored value is still kept by `normalizeSettings`, and an unknown stored value falls back to the new default. There is no migration: every settings save writes every field, so a stored "Save all tabs" can't be told apart from a deliberate choice.
- **Tests that relied on the old default** (`actions.test.ts`, `save.test.ts`, `SettingsView.test.tsx`) now pick "Save all tabs" themselves.

### 2. Welcome page
- **`src/ui/welcome/Welcome.tsx`, `public/_locales/en/messages.json`**: the first step now says the toolbar button lets you choose what to save, and the save-all shortcut saves every tab in the window.

### 3. Tests
- **`src/core/__tests__/settings.test.ts`** (new) and **`src/background/__tests__/install.test.ts`**: the default, kept stored values, the fallback for unknown values, a fresh install setting the popup, and an update keeping a stored "Save all tabs".
- **`e2e/save-menu-default.spec.ts`** (new): on a fresh profile in real Chromium, the toolbar popup is set to the save menu and Settings shows that choice; storing "Save all tabs" clears the popup.

## Verification & Test Results

### Automated Tests
- New unit tests failed on the code before the change (3 of them: the default, the unknown-value fallback and the fresh install), then passed after it: **Passed**
- Browser tests in CI on the branch, including both new ones: **Passed** (26 passed)

### Regression Testing
- Full unit suite: **Passed** (468 tests)
- Typecheck, lint, string catalogue check and production build: **Passed**

## Manual Verification

1. Load the built extension unpacked in a fresh Chrome profile.
2. Press the Tabula Rasa toolbar button: the save menu opens and no tabs close.
3. Open Settings: "When I click the toolbar button" shows "Show a menu with save options".
4. On an install that was already set up, the toolbar button keeps doing what it did before; switch it in Settings to get the menu.

## Follow-ups

- None for this change. The folder rename browser test is still known to be flaky.
