# Findings: saved chrome:// pages don't reopen or clear

## Problem

A tab saved from `chrome://extensions/` stays in the list, but clicking it (or restoring its group) does nothing: no tab opens, and the entry stays in the list even with **Remove tabs from the list** turned on. Nothing on screen says why. The expected result is that the page opens like any other saved tab and, with that setting on, leaves the list.

## Investigation

- Followed the click on a tab item: `TabRow` → `actions.openTab` (`src/ui/library/actions.ts:186`) → `openSavedTab` (`src/core/restore.ts:211`). Group restore goes through `restoreGroup` → `restoreTabs` (`src/core/restore.ts:100`); "restore selected" through `restoreTabIds` → `restoreTabs`.
- Every path filters the URL through `isRestorable` (`src/core/restore.ts:31`) before calling `chrome.tabs.create`. That function returns `false` for every `chrome://` URL except the new tab page, so `chrome://extensions/` is never handed to Chrome at all.
- Checked what Chrome itself refuses. Chromium's `PrepareURLForNavigation` (`chrome/browser/extensions/extension_tab_util.cc`), which `tabs.create`, `tabs.update` and `windows.create` all go through, rejects only invalid URLs, a fixed list of debug hosts (crash, hang, kill, quit, restart, browser crash, memory exhaust and similar), `devtools://` without the devtools or debugger permission, and `chrome-untrusted://`. Ordinary pages such as `chrome://extensions` and `chrome://settings` are allowed. Since Chrome 118, `file://` URLs are refused unless **Allow access to file URLs** is on for the extension, and `javascript:` URLs are refused by all tab and window APIs.
- The extension already relies on this: the Settings view opens `chrome://extensions/shortcuts` with `chrome.tabs.create` (`src/ui/views/SettingsView.tsx:924`).
- The rule came from the original design, which assumed privileged URLs can't be opened ("Privileged URLs (chrome://, file:// without access) on restore: skipped and kept", `spec/tabula-rasa/design.md:106`; REQ-8.0.4 and AC 8.3). The unit test `isRestorable` pins that assumption (`src/core/__tests__/restore.test.ts:30-31`).
- The same filter is used by the omnibox (`src/background/actions.ts:103`) and by reopening recently closed tabs (`src/ui/views/ClosedView.tsx:114`), so both skip `chrome://` pages the same way.
- `file://` is treated the other way round: `isRestorable` accepts it, so without file access the call reaches Chrome and fails, and the tab is kept with only a console warning.

## Root Cause(s)

1. **`isRestorable` refuses pages Chrome would open** (`src/core/restore.ts:36`). Any `chrome://` URL other than `chrome://newtab` is reported as not restorable, so `openSavedTab` returns `{ opened: false }` without trying, and `restoreTabs` puts it in `failed`.
2. **The entry doesn't clear because nothing opened.** Removal after restore only removes tabs that opened (`src/core/restore.ts:201`, `src/core/restore.ts:228`), so a skipped tab always stays, whatever the setting.
3. **Opening a single tab fails silently.** `actions.openTab` shows a toast only when the library changed (`src/ui/library/actions.ts:189-191`), and `restoreTabIds` shows nothing when tabs are skipped, so the click looks like it did nothing. Only group restore reports skipped tabs.

```mermaid
sequenceDiagram
  participant Row as Tab item click
  participant A as actions.openTab
  participant R as openSavedTab
  participant C as chrome.tabs.create
  Row->>A: click
  A->>R: open, keep = false
  R->>R: isRestorable("chrome://extensions/") is false
  R-->>A: opened: false (Chrome never asked)
  A-->>Row: library unchanged, no toast
```

## Recommended Fix

- Narrow `isRestorable` to what Chrome actually refuses, so ordinary `chrome://` pages (and `chrome-extension://`, `view-source:`, `about:` pages) are attempted: keep refusing `javascript:`, `data:`, `chrome-untrusted:`, `devtools:` and the browser debug hosts (crash, hang, kill, quit, restart and the like), which would otherwise crash or close the browser if Chrome ever stopped refusing them.
- For `file://`, check `chrome.extension.isAllowedFileSchemeAccess()` before trying, and when access is off keep the tab and say how to turn on **Allow access to file URLs**.
- Keep the existing per-tab `try`/`catch`, so anything Chrome still refuses is kept and reported rather than lost.
- Tell the user when a tab can't be opened, on a single-tab click and on "restore selected", the way group restore already does.
- Apply the same rule to the omnibox and to reopening recently closed tabs.
- Regression tests: unit tests for the new rule and the messages, and a browser test that saves `chrome://extensions/`, opens it from the list, and checks it opens and leaves the list.
