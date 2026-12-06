# Walkthrough: Skip the sync safety net write when the mirror hasn't changed

The sync safety net now skips its write to sync storage when the mirror it would write matches the one already there. Before, Chrome's habit of returning stored objects with their keys sorted made the comparison fail every time, so the whole mirror (up to about 90 KB) was written again after every library change.

## What Was Implemented

### 1. Shared helper

- **`src/core/json.ts`** (new): `canonicalJson`, moved unchanged from the agent service. It turns a value into JSON with every object's keys sorted, so two values that differ only in key order give the same text.
- **`src/background/agent/service.ts`**: imports `canonicalJson` from the new module. Its behavior is unchanged.

### 2. Sync safety net

- **`src/background/backups.ts`**: `updateSyncSafetyNet` compares the stored and new mirror with `canonicalJson` instead of `JSON.stringify`, still with the `sn:meta` timestamp set aside. Neither the order of the items nor the order of keys inside `sn:meta` affects the result now. A comment explains why.

### 3. Tests and changelog

- **`src/background/__tests__/backups.test.ts`**: a new regression test turns on `sortKeys` for the fake sync area, as real Chrome stores objects. A second run with the same library must return `'unchanged'` and leave `sn:meta.at` as it was, and a renamed group must still be written and move `sn:meta.at`.
- **`src/core/__tests__/json.test.ts`** (new): the `canonicalJson` test, moved unchanged from the agent service tests.
- **`CHANGELOG.md`**: a "Fixed" entry under Unreleased.

## Verification & Test Results

### Automated Tests

- The new regression test was committed before the fix and **failed** on the old comparison: the second run returned `'written'` instead of `'unchanged'`. With the fix it **passed**.
- Coverage run (`npm run coverage`): 861 tests in 70 files, **Passed**, within the existing thresholds.
- Typecheck, lint, string catalogue check and build: **Passed**.

### Regression Testing

- The existing sync safety net tests (stale chunks, size limits, empty library, errors, restore offer) and the moved `canonicalJson` test still pass, as do the agent service tests that use `canonicalJson`.

## Manual Verification

1. Load the built extension unpacked in Chrome with **Sync safety net** on in Settings, and save a group.
2. Open the service worker's DevTools console and run `chrome.storage.sync.onChanged.addListener((c) => console.log('sync write', Object.keys(c)))`.
3. Wait about a minute: one `sync write` line appears for the first mirror.
4. Make a library change that doesn't touch the mirrored groups' titles, links or link titles, such as renaming a folder, and wait about a minute: no new `sync write` line appears.
5. Rename a group and wait about a minute: a `sync write` line appears, and Backups shows the mirror as updated just now.

## Follow-ups

- The page save reaction has a similar comparison that counts key order. It gets its own spec.
