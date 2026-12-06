# Walkthrough: Save incognito tabs

Saves you start yourself can now include incognito tabs. A new Saving setting, "Include incognito tabs when saving", has three choices: No (the default), "Yes, and ask every time", and "Yes, automatically". History, automatic backups, crash protection, the Live panel and agent (MCP) saves keep skipping incognito tabs whatever the setting says.

## What Was Implemented

### 1. Setting
- **`src/core/settings.ts`**: `IncognitoSaving` (`'off' | 'ask' | 'auto'`), `Settings.incognitoSaving`, default `'off'`, and an `ENUMS` entry so an unknown stored value falls back to `'off'`.

### 2. Saving
- **`src/background/save.ts`**:
  - `isNeverSaved(tab, includeIncognito)` rejects incognito tabs unless told otherwise. `isEligible` passes the setting, so the Live panel and other callers that don't pass it still skip them.
  - `saveTabs` with `incognito: 'auto'` saves incognito tabs into their own group, "Incognito – <date>", in the chosen folder. Auto-sort rules and the per-window split don't apply to it. It is created in the same single "Save tabs" change, so one undo removes it with the rest.
  - With `incognito: 'ask'`, normal tabs are saved and closed as usual and the incognito tabs stay open. Their ids and the save's options (folder, target group, close, title) are kept in `chrome.storage.session` under `tr-incognito:<time>`, and `askIncognito` asks the user. A selection of only incognito tabs asks at once and saves nothing.
  - `saveByMode` passes the setting, so the toolbar button, shortcuts, context menus, popup and dashboard all follow it. Agent saves go through `isNeverSaved(tab)` and never pass it.
  - `confirmIncognitoSave(id)` saves the held tabs that are still open and still incognito, with the options of the save that held them, and closes them when that save would have. `dismissIncognitoSave(id)` forgets the question and touches nothing.
  - `pendingIncognitoSaves()` lists the waiting questions, drops those whose tabs are all gone, and `updateIncognitoBadge()` shows or clears a "!" on the toolbar button with a tooltip such as "2 incognito tabs waiting".
- **When notifications are blocked**: `askIncognito` checks `chrome.notifications.getPermissionLevel()`. If it is not `granted`, it relies on the badge and opens or focuses the dashboard, where the banner asks the same question. If the notification is shown but ignored, the tabs stay open and the banner and badge remain until answered.
- **`src/background/common.ts`**: `INCOGNITO_NOTIFICATION_PREFIX = 'tr-incognito:'`.

### 3. Answering
- **`src/background/actions.ts`**: `onNotificationClicked(id, buttonIndex)` treats button 0 ("Save them") as confirm, and button 1 ("Leave open") or a click on the notification itself as dismiss. The existing "saved" notification still opens the dashboard. New page messages `incognitoPending`, `incognitoConfirm` and `incognitoDismiss`.
- **`src/background/main.ts`**: passes the clicked button index to the handler.
- **`src/ui/components/IncognitoPrompt.tsx`**: a banner with "Save them" and "Leave open", shown at the top of the popup and in the dashboard and side panel banners. It lists waiting questions through the service worker and refreshes when session storage changes.
- **`src/ui/styles/views.css`**: styles for the banner, which the popup needs because it doesn't load the dashboard's banner rules.

### 4. Settings page and strings
- **`src/ui/views/SettingsView.tsx`**: a three-way control with a hint that these tabs are stored permanently in the library, backups and exports. Under it, while the choice is not No, a status line from `chrome.extension.isAllowedIncognitoAccess()` says "Allowed in incognito." or "Allow in incognito is off for Tabula Rasa, so this has no effect. Turn it on at chrome://extensions."
- **`public/_locales/en/messages.json`**: strings for the label, options, hint, both status lines and the banner (regenerated with `npm run i18n`).

### 5. Test support
- **`test/chrome-fake.ts`**: `isAllowedIncognitoAccess`, `notifications.getPermissionLevel`, a record of cleared notifications, and a toolbar badge and title.

### Differences from the plan
- **Texts in the background are English only.** The notification title and message, its two button labels, and the badge tooltip are written in `save.ts`, as the other background notification texts are, because the service worker has no string lookup. The setting, its hint, the status lines and the banner are in the catalogue. TASK-12 listed the notification and badge texts too; they are not there.
- **Order.** The test support (TASK-13) and the pending list and badge (TASK-19) were built before the questions that use them, since the later tasks' tests need them.
- **The banner repeats the key prefix** `tr-incognito:` instead of importing the service worker's constant, so the page doesn't pull in background code. A test fails if the two drift apart.

## Verification & Test Results

### Automated Tests
Vitest cases, run on Windows:
- With the setting off, incognito tabs are left open, nothing is asked, no badge: **Passed**
- Auto saves them into "Incognito – <date>" (own folder when given, rules ignored), closes them, and the other tabs keep their usual group: **Passed**
- Ask saves and closes the normal tabs, keeps the incognito ones open, and asks with "Save them" and "Leave open"; only-incognito selections ask at once and save nothing: **Passed**
- Confirm saves the tabs still open (one closed in between is skipped), closes them, clears the question, notification and badge, and a second answer does nothing: **Passed**
- Dismiss and a click on the notification leave the tabs open; only button 0 saves: **Passed**
- Notifications denied: no notification, badge "!" with the tooltip, the dashboard opens, answering clears the badge: **Passed**
- A question whose tabs are all gone is dropped: **Passed**
- Agent `save_open_tabs` still skips an incognito tab with the setting on: **Passed**
- Setting default, each valid value kept, invalid values fall back to `'off'`: **Passed**
- Settings control shows and saves each choice; the status line appears only when the choice is on and follows Allow in incognito: **Passed**
- Banner: nothing when empty, counts for one and several tabs, the right question answered, refresh on change, nothing when the service worker can't be reached, same key prefix as the service worker: **Passed**
- The registered notification listeners, end to end: **Passed**

### Regression Testing
- `npm test`: 67 files passed, 1 skipped; 837 tests passed, 8 skipped, 0 failed.
- `npm run typecheck`, `npm run lint`, `npm run i18n:check`, `npm run build`: **Passed**.
- `npm run e2e`: 41 passed, 3 skipped, 0 failed.

## Manual Verification
Not yet run by hand in a real browser. The notification, badge and incognito behavior come from Chrome and the fake only approximates them.
1. Load the built extension unpacked. On `chrome://extensions`, turn on "Allow in incognito" for Tabula Rasa.
2. In Settings under Saving, pick "Yes, and ask every time". The status line says "Allowed in incognito."
3. Open an incognito window with two pages and a normal window with one. Press All windows in the toolbar menu. The normal tab is saved and closed, the incognito pages stay open, and a notification offers "Save them" and "Leave open".
4. Press "Save them". The incognito pages are saved to a group "Incognito – <date>" and closed. Repeat and press "Leave open": nothing is saved and the pages stay.
5. Block notifications for Chrome in the system settings and repeat step 3. A "!" appears on the toolbar button, the dashboard opens, and its banner asks the question.
6. Pick "Yes, automatically" and save all windows: incognito pages go straight into their own group.
7. Turn "Allow in incognito" off and reopen Settings: the status line says it has no effect.

## Follow-ups
- Translating the notification and badge texts needs a string lookup in the service worker.
- The incognito group is stored like any other group and appears in backups, exports and sync; the settings hint says so, and there is no separate "private" store.
