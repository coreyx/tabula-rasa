# Walkthrough: Reopen saved chrome:// pages

Saved `chrome://` pages such as `chrome://extensions/` now reopen from the list and, with **Remove tabs from the list when I open them** on, leave it. Restore used to refuse every `chrome://` page except the new tab page without trying, so those tabs never opened and never cleared. It now refuses only what Chrome itself won't let an extension open, checks file access before opening `file://` links, and says so whenever a tab is kept.

Cause: [Investigation findings](../../investigations/privileged-url-restore/findings.md). Plan: [Implementation plan](implementation_plan.md).

## What Was Implemented

### 1. What restore opens
- **`src/core/restore.ts`**: `isRestorable` now refuses only empty URLs, `javascript:`, `data:`, `vbscript:`, `blob:`, `chrome-untrusted:` and `devtools:` links, and `chrome://` or `about:` debug pages that crash, hang or quit the browser (`BROWSER_DEBUG_HOSTS`). Other `chrome://` pages, `chrome-extension://`, `view-source:` and `about:blank` open.
- `file://` links open only when `chrome.extension.isAllowedFileSchemeAccess()` says Tabula Rasa has file access. It's checked once per restore, and only when a file link is in it. Without access those tabs are kept and listed in the new `RestoreResult.needFileAccess`.
- `openSavedTab` returns why a tab was kept: `blocked`, `file-access` or `error`.

### 2. The omnibox
- **`src/background/actions.ts`**: a saved `chrome://` page typed after the `tr` keyword opens. A file link without access, or a page Chrome refuses, falls back to the dashboard's search instead of failing silently.

### 3. Messages
- **`src/ui/library/actions.ts`**: clicking a tab that can't be opened keeps it and says so: "Chrome doesn’t let extensions open that page, so it was kept." A file link without access says to turn on **Allow access to file URLs**, with an **Open settings** button to the extension's details page. Restoring a group or a selection reports kept tabs the same way. The strings are in `public/_locales/en/messages.json`.

## Verification & Test Results

### Automated Tests
- **`src/core/__tests__/restore.test.ts`**, **`src/background/__tests__/actions.test.ts`**, new **`src/ui/__tests__/tabopen.test.tsx`**: which URLs restore accepts and refuses, including every debug page; groups and selections with `chrome://` pages, refused pages and file links with access on and off; the messages and the **Open settings** button; the omnibox fallback. The unit tests' Chrome fake now refuses what Chrome refuses. All 16 new unit tests fail against the code before the fix: **Passed** with it.
- **`e2e/privileged-url.spec.ts`** (3 tests, real Chromium in CI): clicking a saved `chrome://extensions/` tab opens it and removes it; restoring a group of `chrome://version/` and `chrome://settings/` opens both and empties the group; a saved file link opens with file access on, and without access it's kept with the message, whose button opens the extension's details page: **Passed** on main (GitHub Actions run 47294970473, all 23 browser tests).
- The same browser tests were run in CI against the code before the fix: all three **Failed**, so they catch the reported bug.

### Regression Testing
- Full unit suite: 41 files, 463 tests **Passed**; typecheck, lint, coverage thresholds, string catalogue check and build **Passed**.

### Changes from the plan
- The plan expected file access to be off for an extension loaded the way the browser tests load it. Chrome turns it on for an extension loaded from the command line, and turning it off on `chrome://extensions` reloads the extension, after which Chrome blocks its pages. So the browser test checks that a file link opens with access on, then tells the page that access is off to check the message and its button. Chrome's own refusal of file links without access is covered by the unit tests' fake.

## Manual Verification
1. Load the built extension, open `chrome://extensions/`, and save that tab.
2. With **Remove tabs from the list when I open them** on, click the saved tab: `chrome://extensions/` opens and the tab leaves the list, with the usual Undo message.
3. Save `chrome://settings/` and `chrome://history/` together and restore the group: both open and the group is removed.
4. Save a local file's tab (`file:///…`). With **Allow access to file URLs** off for Tabula Rasa, click it: a message explains the switch and **Open settings** goes to the extension's details page; the tab stays. Turn the switch on and click again: the file opens.
5. Type a saved `chrome://` URL in the omnibox after the `tr` keyword: the page opens.

## Follow-ups
- The **Allow access to file URLs** switch is always shown for an unpacked extension. For one installed from the Chrome Web Store, Chrome reportedly shows it only when the manifest asks for file URLs (for example `"optional_host_permissions": ["file:///*"]`), which Tabula Rasa's manifest doesn't. A store build may therefore have no switch to turn on, and file links could never open there.
- The 20,000-tab performance browser test failed its first-render budget on some CI runs and passed on others with the same code (first render between 657 ms and 1,186 ms against a 1,000 ms CI budget). It's runner noise, not this change.
