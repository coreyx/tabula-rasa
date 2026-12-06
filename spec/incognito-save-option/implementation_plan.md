---
status: approved
---

# Optional saving of incognito tabs

Tabula Rasa never saves or closes incognito tabs, so "Save all tabs" leaves them open even when "Allow in incognito" is on. Add a Saving setting, "Include incognito tabs when saving", that is off by default and has two modes when on: ask every time, or save automatically. It applies to manual saves only.

**Related documents**

- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!IMPORTANT]
> Incognito tabs saved this way are written to the permanent library, and from there into snapshots, file backups, bookmark mirror and exports. That undoes what private browsing is for, which is why the setting is off by default and the Settings page says so next to the control.

> [!IMPORTANT]
> In **Automatically** mode every manual save (toolbar, shortcut, right-click menu, popup, dashboard) includes incognito tabs and, with "Close tabs after saving them" on, closes them. There is no prompt.

> [!NOTE]
> **Ask every time** saves and closes the normal tabs as today, then holds the incognito tabs back and asks: "N incognito tabs weren't saved" with the buttons "Save them" and "Leave open". If only incognito tabs were selected, the question appears at once. Ignoring or dismissing it, or clicking the notification itself, leaves the tabs open.

> [!NOTE]
> The question is asked in up to three places, so it still reaches the user when notifications are blocked in Chrome or Windows. (1) A notification, when notifications are allowed. (2) A banner with the same two buttons at the top of the popup and the dashboard, whenever a question is waiting. (3) When notifications are blocked, the toolbar icon also gets a "!" badge and the dashboard opens (or is brought forward) showing the banner, because the user has just pressed save and a tab opening is expected. Held-back tabs are kept only until the browser restarts; after that they are simply still open or gone with their windows, and nothing is saved.

> [!NOTE]
> Incognito tabs are saved into their own group, "Incognito – <date>", so they are easy to find and delete. Auto-sort rules are not applied to them. The group is unfiled unless a destination folder or group was chosen for the save, in which case it goes there.

> [!NOTE]
> The setting does nothing until Chrome's "Allow in incognito" is on for the extension; Chrome hides incognito tabs from it otherwise. The Settings page shows whether it is on and points to `chrome://extensions`.

> [!NOTE]
> Still skipping incognito tabs, whatever the setting: history, automatic backups, crash protection, the Live panel and agent (MCP) saves. If the save closes the last tabs of the only open window and that is an incognito window, the dashboard opens in it first, the same as for a normal window.

## Open Questions

None at this time.

## Proposed Changes

### Setting

#### [MODIFY] `src/core/settings.ts`
- [x] **TASK-1:** Add `export type IncognitoSaving = 'off' | 'ask' | 'auto'` and the field `incognitoSaving: IncognitoSaving` to `Settings`, defaulting to `'off'` in `DEFAULT_SETTINGS`, with `incognitoSaving: ['off', 'ask', 'auto']` in `ENUMS` so a stored bad value falls back to `'off'`.

### Saving

#### [MODIFY] `src/background/save.ts`
- [x] **TASK-2:** Make incognito tabs eligible only when asked. `isNeverSaved(t, includeIncognito = false)` rejects `t.incognito` only when `includeIncognito` is false; `isEligible` and `selectTabs` pass `settings.incognitoSaving !== 'off'`. Agent saves call `isNeverSaved(tab)` and `saveTabs` without the new option, so they keep skipping incognito tabs.
- [x] **TASK-3:** Add `SaveOptions.incognito?: IncognitoSaving` (default `'off'`). In `saveTabs`, split `source` into normal and incognito tabs. With `'off'` the incognito tabs are dropped as today. With `'auto'` they are saved in the same single "Save tabs" change, as one extra group titled `Incognito – <date>` without auto-sort rules (plan entries carry their own title and folder), and they close with the others when `shouldClose`. With `targetGroupId` they are added to that group.
- [x] **TASK-4:** With `incognito: 'ask'`, `saveTabs` saves and closes the normal tabs as above, then stores the held-back incognito tab ids and the save's `folderId`, `targetGroupId` and `close` in `chrome.storage.session` under `tr-incognito:<now>` and calls `askIncognito` (TASK-18) to ask the user. When the selection holds only incognito tabs, the first part is skipped and the prompt is shown at once.
- [x] **TASK-5:** `saveByMode` passes `incognito: settings.incognitoSaving` to `saveTabs`, so toolbar, shortcut, menus, popup and dashboard saves (the callers that go through it) follow the setting.
- [x] **TASK-6:** Export `confirmIncognitoSave(notificationId)`: read and remove the stored entry, drop tab ids that no longer exist or are no longer incognito, and call `saveTabs` with `incognito: 'auto'` and the stored options. Export `dismissIncognitoSave(notificationId)`, which only removes the entry. Both clear the matching notification and refresh the badge (TASK-19).

#### [MODIFY] `src/background/common.ts`
- [x] **TASK-7:** Add `INCOGNITO_NOTIFICATION_PREFIX = 'tr-incognito:'` next to the other notification prefixes.

#### [MODIFY] `src/background/actions.ts`
- [x] **TASK-8:** Change `onNotificationClicked(id, buttonIndex?)`. For an incognito notification, button 0 calls `confirmIncognitoSave`, button 1 calls `dismissIncognitoSave`, and a click on the body clears the notification and calls `dismissIncognitoSave`. The existing "saved" notification behavior is unchanged.

#### [MODIFY] `src/background/main.ts`
- [x] **TASK-9:** Pass the button index from `chrome.notifications.onButtonClicked` (`(id, buttonIndex) => onNotificationClicked(id, buttonIndex)`).

### Asking when notifications are blocked

#### [MODIFY] `src/background/save.ts`
- [x] **TASK-18:** Add `askIncognito(id, count)`. It reads `chrome.notifications.getPermissionLevel()`. When the level is `granted`, it shows the notification with "Save them" and "Leave open" as before. Otherwise it sets the toolbar badge (TASK-19) and opens the dashboard, or focuses it when already open, so the banner (TASK-21) is in front of the user. The banner is always available whether or not the notification was shown.
- [x] **TASK-19:** Add `pendingIncognitoSaves()`, which lists the stored `tr-incognito:*` entries (id, tab count, saved options), and `updateIncognitoBadge()`. The badge shows "!" with the tooltip "N incognito tabs waiting" while entries exist and is cleared when none remain. Call it after every store, confirm and dismiss.

#### [MODIFY] the background message handler that routes `handleSaveMessage`
- [x] **TASK-20:** Add three message types: list the pending questions, confirm one by id, dismiss one by id. They call `pendingIncognitoSaves`, `confirmIncognitoSave` and `dismissIncognitoSave`, so the banner needs no direct access to `chrome.storage.session`.

#### [NEW] `src/ui/components/IncognitoPrompt.tsx`
- [ ] **TASK-21:** Add a banner component that asks the background for the pending questions, listens for `chrome.storage.onChanged` in the session area to refresh, and shows "N incognito tabs weren't saved" with the buttons "Save them" and "Leave open" for each. It renders nothing when there is none. Show it at the top of the popup and of the dashboard.

### Settings page

#### [MODIFY] `src/ui/views/SettingsView.tsx`
- [ ] **TASK-10:** In `savingRows`, add a `Choice` row, "Include incognito tabs when saving", with options "No" (`off`), "Yes, and ask every time" (`ask`) and "Yes, automatically" (`auto`). A hint says these tabs are stored permanently in the library, backups and exports.
- [ ] **TASK-11:** Under the row, show a status line from `chrome.extension.isAllowedIncognitoAccess()`: when it is off, "Allow in incognito is off for Tabula Rasa, so this has no effect. Turn it on at chrome://extensions." and when on, "Allowed in incognito." The line shows only when the setting is not `off`.

#### [MODIFY] `public/_locales/en/messages.json`
- [ ] **TASK-12:** Add the new strings (setting label, three options, hint, two status lines, notification title and message text, the two button labels, the banner text, the badge tooltip) and any matching keys the string catalogue check requires.

### Tests

#### [MODIFY] `test/chrome-fake.ts`
- [x] **TASK-13:** Add `extension.isAllowedIncognitoAccess` with a test helper to turn it on or off, and make sure the fake's tabs and notifications support `incognito` tabs, notification buttons and `chrome.storage.session`. Add `notifications.getPermissionLevel` with a helper to set it to `granted` or `denied`, and `action.setBadgeText` / `setTitle` that record their last value.

#### [MODIFY] `src/background/__tests__/save.test.ts`
- [ ] **TASK-14:** Change the existing "never selects … incognito tabs" test to hold with the setting off, and add cases for: `auto` saving incognito tabs into their own "Incognito – <date>" group and closing them; `ask` saving and closing normal tabs and leaving the incognito ones open with a notification; only-incognito selection prompting at once; `confirmIncognitoSave` saving and closing, skipping tabs closed in between; `dismissIncognitoSave` leaving them open; agent saves still skipping incognito tabs with the setting on; with notifications denied, `ask` sets the badge and opens the dashboard instead of notifying, and confirming or dismissing clears the badge.

#### [MODIFY] `src/core/__tests__/settings.test.ts`
- [ ] **TASK-15:** Add a case that the default is `'off'`, a valid value is kept, and an invalid stored value falls back to `'off'`.

#### [MODIFY] `src/ui/views/__tests__/SettingsView.test.tsx`
- [ ] **TASK-16:** Add cases that the control shows and saves each of the three values, and that the status line appears only when the setting is on and follows the Allow in incognito state.

#### [MODIFY] `src/background/__tests__/actions.test.ts`
- [ ] **TASK-17:** Add cases that the notification's "Save them" button saves, "Leave open" and a body click leave the tabs open, and the existing "saved" notification still opens the dashboard.

#### [NEW] `src/ui/components/__tests__/IncognitoPrompt.test.tsx`
- [ ] **TASK-22:** Add cases that the banner renders nothing with no pending question, shows the count and both buttons when one is waiting, sends confirm or dismiss for the right id, and refreshes when the stored entries change.

## Verification Plan

### Automated Tests

The Vitest cases in TASK-14 to TASK-17 and TASK-22 run in CI (`.github/workflows/ci.yml`). They verify:

1. With the setting off, no incognito tab is selected or saved, as before.
2. In `auto`, an incognito tab is saved into an "Incognito – <date>" group and closed.
3. In `ask`, normal tabs are saved and closed, incognito tabs are held back and a notification is shown; "Save them" saves and closes them, "Leave open", a body click and a dismissal leave them open.
4. An invalid stored setting falls back to `off`.
5. The Settings control and its status line.
6. Agent saves still skip incognito tabs.
7. With notifications blocked, `ask` shows the badge and opens the dashboard banner; the banner buttons save or leave the tabs.

Also run the full unit suite, typecheck, lint, `npm run i18n:check` and the build. The browser tests (`npm run e2e`) are re-run as a regression check; Playwright's Chromium can't run an incognito window with the extension, so that part is manual.

### Manual Verification

1. Load the built extension unpacked, and on `chrome://extensions` turn on "Allow in incognito" for it.
2. Open one normal and one incognito window, each with a couple of pages. With the setting off, press "Save all tabs" in each window: the incognito tabs are not saved or closed.
3. In Settings, choose "Yes, and ask every time". The status line says "Allowed in incognito." Turn "Allow in incognito" off and reload Settings: the line says it has no effect.
4. With it on again, save the normal window: its tabs are saved and closed. Save the incognito window: a notification "N incognito tabs weren't saved" appears. Click "Leave open": nothing is saved. Repeat and click "Save them": an "Incognito – <date>" group appears and the tabs close.
5. Choose "Yes, automatically" and save the incognito window with the toolbar button, then with the keyboard shortcut: the tabs are saved and closed with no prompt.
6. Block notifications for Chrome (Windows Settings, or Do Not Disturb), choose "Yes, and ask every time", and save the incognito window: no notification appears, the toolbar icon shows "!", and the dashboard opens with the banner. Click "Save them" and confirm the group appears and the badge clears. Repeat and click "Leave open".
7. Choose "No" and confirm incognito tabs are left alone again. Confirm the History view does not list pages visited in the incognito window.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The control reuses the Settings page's existing `Choice` row.
