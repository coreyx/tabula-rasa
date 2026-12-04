---
status: approved
---

# Toolbar button opens the save menu by default

Change the default toolbar click from "Save all tabs" to "Show a menu with save options", so a new install opens the save menu (This tab, This window, All windows, search and starred items) instead of saving and closing every tab on the first click. Installs that already have a stored toolbar setting keep it.

**Related documents**

- [Tabula Rasa requirements](../tabula-rasa/requirements.md)
- [Toolbar save menu width fix](../save-menu-layout/implementation_plan.md)

## User Review Required

> [!IMPORTANT]
> Existing installs keep the toolbar setting they have stored. Every settings save writes every field, so an install that has ever saved a setting (finishing the welcome page does) has "Save all tabs" stored and can't be told apart from one where it was picked on purpose. Those installs keep saving all tabs on click until it's changed in Settings. Only installs with no stored toolbar setting, which in practice means new installs, get the menu. The alternative, switching every stored "Save all tabs" to the menu on update, is left out because it would also override a deliberate choice.

> [!NOTE]
> The keyboard shortcut (Ctrl/Cmd+Shift+1) and the right-click menu still save straight away; only the toolbar click changes. The welcome page's first step is reworded to match: the toolbar button opens the save menu, and the shortcut saves all tabs.

## Open Questions

None at this time.

## Proposed Changes

### Settings default

#### [MODIFY] `src/core/settings.ts`

- [ ] **TASK-1:** Unit tests for the new default, written to fail on the current code.
  - New `src/core/__tests__/settings.test.ts`: `DEFAULT_SETTINGS.toolbarAction` is `'popup'`; `normalizeSettings(undefined)` and `normalizeSettings({})` give `'popup'`; stored `'save'` and `'dashboard'` are kept as they are; an unknown stored value falls back to `'popup'`.
  - In `src/background/__tests__/install.test.ts`: `onInstalled({ reason: 'install' })` with empty storage sets the action popup to `popup.html`; `onInstalled({ reason: 'update' })` with `toolbarAction: 'save'` stored leaves the popup empty.
- [ ] **TASK-2:** Set `DEFAULT_SETTINGS.toolbarAction` to `'popup'`.
  - Update tests that relied on the old default: the toolbar save tests in `src/background/__tests__/actions.test.ts` and `src/background/__tests__/save.test.ts` set `toolbarAction: 'save'` themselves, and the settings view test in `src/ui/views/__tests__/SettingsView.test.tsx` picks "Save all tabs" so it still proves a change is saved.

### Welcome page

#### [MODIFY] `src/ui/welcome/Welcome.tsx` and `public/_locales/en/messages.json`

- [ ] **TASK-3:** Reword the first welcome step to match the new default: `wlSave1` becomes "Click the Tabula Rasa button in the toolbar to choose what to save, or press", and `wlSave2` becomes "to save every tab in the window into a new, dated group and close them, so your browser is clear again." Fallback strings in `Welcome.tsx` match the catalogue, and the welcome test covers the new wording.

### Browser test

#### [NEW] `e2e/save-menu-default.spec.ts`

- [ ] **TASK-4:** Browser test on a fresh profile, in real Chromium: with nothing in storage, the service worker's `chrome.action.getPopup({})` returns the extension's `popup.html`, and the Settings page shows "Show a menu with save options" selected under "When I click the toolbar button". A second case stores `toolbarAction: 'save'` and checks the popup is cleared, so a stored choice still wins over the default.

## Verification Plan

### Automated Tests

The unit tests in TASK-1 and the browser test in TASK-4 run in CI (`.github/workflows/ci.yml`). They verify:

1. A new install's toolbar click opens the save menu.
2. A stored "Save all tabs" or "Open Tabula Rasa" setting is kept.
3. The Settings page shows the menu option selected by default.

Also run the full unit suite, typecheck, lint, string catalogue check and build.

### Manual Verification

1. Load the built extension unpacked in a fresh Chrome profile.
2. Press the Tabula Rasa toolbar button: the save menu opens and no tabs are closed.
3. Open Settings: "When I click the toolbar button" shows "Show a menu with save options".
4. Switch it to "Save all tabs", reload the extension, and press the toolbar button: the window's tabs are saved and closed.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The only visible change is the welcome page's wording.
