# Findings: The sync safety net rewrites its mirror when nothing changed

## Problem

After any library change, the sync safety net alarm runs `updateSyncSafetyNet` (`src/background/backups.ts:70`). It is meant to skip the write and return `'unchanged'` when the mirror it would write matches what is already in `chrome.storage.sync`. In real Chrome it never does: every run writes every mirror item again, even when the mirrored groups are exactly the same.

## Investigation

- The agent access work found that real Chrome hands stored objects back with their keys in sorted order, not the order they were written (see the [agent access walkthrough](../../spec/mcp-server/walkthrough.md), section 6). The test fake can mimic this with `FakeStorageArea.sortKeys` (`test/chrome-fake.ts:66-84`), but only the agent tests turn it on.
- `updateSyncSafetyNet` compares the stored mirror with the newly packed one through a local `strip` helper (`src/background/backups.ts:77-85`). It sorts the item keys (`sn:meta`, `sn:0`, ...), but turns each value into JSON with `JSON.stringify` as it stands, so the order of keys inside each value counts.
- The chunks (`sn:0..n`) are arrays (`src/core/safetynet.ts:43`), so key order can't affect them. `sn:meta` is an object, written by `packMirror` in the order `v, at, chunks, groups, tabs, totalGroups` (`src/core/safetynet.ts:102-109`). Read back from Chrome it comes in sorted order, `at, chunks, groups, tabs, totalGroups, v`. Spreading it and resetting `at` (`backups.ts:81`) keeps that order, so the stored and new meta never give the same JSON.
- Reproduced the comparison outside the extension with a short script: a mirror stored with sorted keys and the same mirror freshly packed give different `strip` output, so the function reports a write.
- The existing unit test (`src/background/__tests__/backups.test.ts:94-103`) expects `'unchanged'` on a second run and passes, because the sync area in the fake keeps keys in written order.

## Root Cause(s)

1. **The comparison depends on key order inside `sn:meta`** (`src/background/backups.ts:81-83`). Chrome returns the stored meta with sorted keys, while `packMirror` builds it in a different order, so `strip(existing) === strip(items)` (`backups.ts:85`) is always false in real Chrome.
2. **The test fake hid it**: the sync area doesn't sort keys in `backups.test.ts`, so the test compares two objects in the same order.

Effects: each library change, after the 30-second debounce, writes the whole mirror (up to about 90 KB) to sync storage again, which counts against Chrome's sync write quotas and pushes a sync to the user's other devices. It also moves `sn:meta.at` forward each time, so the "last mirrored" time shown under Backups reflects the last library change rather than the last change to the mirrored groups.

## Recommended Fix

Compare the two mirrors in a form that ignores key order, using the same sorted-keys JSON that the agent service already uses (`canonicalJson`, `src/background/agent/service.ts:402`), moved to a shared module so both can use it. Add a regression test that turns on `sortKeys` for the sync area and expects `'unchanged'` on a second run.
