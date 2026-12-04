---
status: approved
---

# Reopen saved chrome:// pages and explain tabs that can't open

Saved `chrome://` pages such as `chrome://extensions/` never reopen, and so never leave the list, because restore treats every `chrome://` URL except the new tab page as one Chrome won't open, and doesn't even try. This change narrows that rule to what Chrome actually refuses, checks file access before opening `file://` links, and tells the user whenever a tab is kept because it couldn't be opened.

**Related documents**

- [Investigation findings](../../investigations/privileged-url-restore/findings.md)
- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!IMPORTANT]
> Restore, a click on a saved tab, the omnibox and reopening recently closed tabs will open `chrome://` pages (settings, extensions, history, downloads and the rest), other extensions' pages, `view-source:` and `about:` pages. They are still refused, kept in the list and reported: `javascript:`, `data:`, `vbscript:` and `blob:` links (the same schemes editing a link already refuses), `chrome-untrusted://` and `devtools://` pages, and Chrome's debug pages that crash, hang, kill, quit or restart the browser (for example `chrome://crash` or `chrome://restart`), so a saved list can never take the browser down.

> [!NOTE]
> `file://` links open only when **Allow access to file URLs** is on for Tabula Rasa, which Chrome requires. When it's off they're kept, and the message offers a button to the extension's details page where that switch is. This is checked once per restore, before anything opens.

> [!NOTE]
> Clicking a saved tab that can't be opened now shows a message saying it was kept, instead of doing nothing. "Restore selected" reports kept tabs the same way group restore already does.

> [!NOTE]
> The original requirements use `chrome://` as the example of a tab that can't be opened (REQ-8.0.4 and AC 8.3, and the matching line in its design). The rule in 8.0.4 still holds for the pages listed above; only the example is out of date. This plan leaves those documents unchanged, so the main spec is not reopened.

## Open Questions

None at this time.

## Proposed Changes

### Restore rules

#### [MODIFY] `src/core/restore.ts`

- [x] **TASK-1:** Narrow what restore refuses, and check file access.
  - `isRestorable(url)` returns `false` for an empty URL; the schemes `javascript:`, `data:`, `vbscript:`, `blob:`, `chrome-untrusted:` and `devtools:`; and `chrome://` or `about:` URLs whose host is one of Chrome's debug hosts (`crash`, `crashdump`, `hang`, `shorthang`, `kill`, `quit`, `restart`, `uithreadhang`, `delayeduithreadhang`, `inducebrowsercrashforrealz`, `memory-exhaust`, `gpuclean`, `gpucrash`, `gpuhang`, `badcastcrash`, `checkcrash`, `memory-pressure-critical`, `memory-pressure-moderate`, `webuijserror`), compared case-insensitively. Everything else returns `true`. `about:` is included because Chrome rewrites `about:kill` to `chrome://kill/`. The list lives in an exported `BROWSER_DEBUG_HOSTS` set with a comment saying why it exists.
  - New `fileAccessAllowed()` returns `chrome.extension.isAllowedFileSchemeAccess()`, and `false` if that throws.
  - `restoreTabs` checks file access once when any tab to open is a `file:` URL; when it's off, those tabs go to `failed` without being tried and their ids are also listed in a new `RestoreResult.needFileAccess: Id[]` field (empty otherwise). The per-tab `try`/`catch` stays, so anything Chrome still refuses is kept and reported.
  - `openSavedTab` returns `{ opened: boolean; reason?: 'blocked' | 'file-access' | 'error' }`: `blocked` when `isRestorable` refuses the URL, `file-access` for a `file:` URL without access, `error` when `chrome.tabs.create` throws. A tab that isn't found returns `{ opened: false }` with no reason.

#### [MODIFY] `src/background/actions.ts`

- [ ] **TASK-2:** In `onOmniboxInputEntered`, treat a `file:` URL without file access like any other URL it can't open, and catch a failed `chrome.tabs.update` or `chrome.tabs.create`. Either way it falls back to opening the dashboard's search for that URL, as it already does for a URL that isn't saved.

### Messages

#### [MODIFY] `src/ui/library/actions.ts`, `public/_locales/en/messages.json`

- [ ] **TASK-3:** Tell the user when a tab is kept because it couldn't be opened.
  - `openTab`: when `openSavedTab` returns a reason, show an error toast. `file-access`: "Turn on “Allow access to file URLs” for Tabula Rasa to open file links. The tab was kept." with an **Open settings** action that opens `chrome://extensions/?id=<extension id>`. `blocked` or `error`: "Chrome doesn’t let extensions open that page, so it was kept."
  - `restoreTabIds`: when tabs fail, show the same toast `restoreGroups` shows ("$1 tabs couldn’t be opened and were kept.").
  - `restoreGroups` and `restoreTabIds`: when every failed tab is in `needFileAccess`, show the file-access message (with its action) instead of the general one.
  - Run `npm run i18n` so the new strings are in the catalogue, and keep `npm run i18n:check` passing.

### Tests

#### [MODIFY] `test/chrome-fake.ts`, `src/core/__tests__/restore.test.ts`; [NEW] `src/ui/__tests__/tabopen.test.tsx`

- [ ] **TASK-4:** Unit tests.
  - The fake gains `chrome.extension.isAllowedFileSchemeAccess` (off by default, switchable from a test), and its `tabs.create`, `tabs.update` and `windows.create` refuse what Chrome refuses: the debug hosts, `chrome-untrusted:`, `devtools:`, and `file:` while access is off.
  - `isRestorable`: accepts `chrome://extensions/`, `chrome://settings`, `CHROME://history`, `chrome-extension://other/page.html`, `view-source:https://a.com`, `about:blank` and `file:///x.html`; refuses each blocked scheme, `chrome://kill`, `chrome://crash/`, `CHROME://Restart`, `about:kill`, empty and blank. The old expectation that `chrome://settings` and `chrome://extensions` are refused is replaced.
  - `restoreTabs`/`restoreGroup`: a group with `chrome://extensions/` opens it and, with remove-after on, removes it. The kept-tab case (AC 8.3) uses `chrome://kill/` instead of `chrome://settings/`. `file:` tabs open with access on and are kept and listed in `needFileAccess` with it off.
  - `openSavedTab`: opens and removes `chrome://extensions/`; returns each reason and keeps the tab.
  - New `tabopen.test.tsx`: clicking a saved tab that can't be opened shows the matching toast and keeps it; the file-access toast's action opens the extension's details page; "restore selected" reports kept tabs.

#### [NEW] `e2e/privileged-url.spec.ts`

- [ ] **TASK-5:** Browser regression test in real Chromium, against the built extension.
  - Seeds a group holding `chrome://extensions/` with **Remove tabs from the list** on, clicks the tab on the dashboard, and checks that a page opens at `chrome://extensions/` and that the tab leaves the list.
  - Seeds a group holding `chrome://version/` and `chrome://settings/`, restores it, and checks both open and the group empties.
  - Seeds a `file://` tab with file access off (the default for an extension loaded this way), clicks it, and checks that the file-access message shows and the tab stays.
  - Fails against the code before this change, since the `chrome://` tabs never open.

## Verification Plan

### Automated Tests

The project already has Vitest unit tests and Playwright browser tests run by CI, so the regression checks live there rather than in a scratch script: whether Chrome opens a page can only be checked in a real browser. They verify:

1. `isRestorable` accepts ordinary `chrome://` and other pages and refuses unsafe schemes and debug pages.
2. Restoring a group or clicking a tab opens `chrome://extensions/` and removes it when the setting is on.
3. `file://` tabs depend on file access, and are kept with an explanation when it's off.
4. A tab that can't be opened is kept and reported, for a click, "restore selected" and a group.
5. In real Chromium, `chrome://extensions/`, `chrome://version/` and `chrome://settings/` reopen from the list.

`npm test`, `npm run typecheck`, `npm run lint`, `npm run i18n:check` and `npm run build` pass locally, and the CI workflow (unit tests and e2e) passes on the pushed commits.

### Manual Verification

1. Load the built extension, open `chrome://extensions/`, and save that tab.
2. With **Remove tabs from the list** on, click the saved tab: `chrome://extensions/` opens and the tab leaves the list, with the usual Undo message.
3. Save `chrome://settings/` and `chrome://history/` together and restore the group: both open and the group is removed.
4. Save a local file's tab (`file:///…`). With **Allow access to file URLs** off for Tabula Rasa, click it: a message explains the switch and **Open settings** goes to the extension's details page; the tab stays. Turn the switch on and click again: the file opens.
5. Type a saved `chrome://` URL in the omnibox after the Tabula Rasa keyword: the page opens.

## Visual design application

No new visuals: the change only adds text to the existing toast, using its existing error style and action button.
