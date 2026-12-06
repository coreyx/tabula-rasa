---
status: approved
---

# Sync safety net: skip the write when the mirror hasn't changed

The sync safety net compares the mirror it is about to write with the one already in sync storage, and skips the write when they match. In real Chrome they never match, because Chrome returns the stored `sn:meta` object with its keys sorted and the comparison counts key order. This plan makes the comparison ignore key order, so an unchanged mirror is no longer written again after every library change.

**Related documents**
- [Investigation findings](../../investigations/sync-safety-net-key-order/findings.md)
- [Agent access spec: walkthrough](../mcp-server/walkthrough.md), section 6, where the same key-order behavior was first found

## User Review Required

> [!NOTE]
> After the fix, `sn:meta.at` changes only when the mirrored groups change. The "last mirrored" time under Backups then shows when the mirror content last changed, not when the library was last touched. That matches what the skip was meant to do in the first place.

> [!NOTE]
> `canonicalJson` moves from `src/background/agent/service.ts` to a new shared module so the background backups code can use it without importing the agent service. The agent service's behavior doesn't change. The page save reaction's similar comparison is separate work and is not changed here.

## Open Questions

None at this time.

## Proposed Changes

### Shared helper

#### [NEW] `src/core/json.ts`
- [ ] **TASK-1:** Move `canonicalJson` here from `src/background/agent/service.ts:402`, with its comment explaining why stored objects come back with sorted keys. Change `service.ts` to import it from `../../core/json`. Move its unit tests from `src/background/agent/__tests__/service.test.ts:416` to a new `src/core/__tests__/json.test.ts`, unchanged.

### Sync safety net

#### [MODIFY] `src/background/__tests__/backups.test.ts`
- [ ] **TASK-2:** Regression test, written first and failing on the current code: with the sync area's `sortKeys` turned on (as real Chrome stores objects), seed the library, run `updateSyncSafetyNet(1)` and expect `'written'`, then run `updateSyncSafetyNet(2)` with the same library and expect `'unchanged'`, with `sn:meta.at` still `1`. Then change a mirrored group's title and expect `'written'` with `sn:meta.at` now `3`, so a real change is still written.

#### [MODIFY] `src/background/backups.ts`
- [ ] **TASK-3:** In `updateSyncSafetyNet`, make the `strip` helper build the filtered object with `at` reset to `0` as now, and return `canonicalJson(out)` instead of `JSON.stringify` of the sorted entries, so neither item order nor key order inside `sn:meta` affects the comparison. Note in a comment that Chrome returns stored objects with sorted keys.

### Documentation

#### [MODIFY] `CHANGELOG.md`
- [ ] **TASK-4:** Add a "Fixed" entry under Unreleased: the sync safety net no longer rewrites its copy in sync storage after every library change when the mirrored groups are the same.

## Verification Plan

### Automated Tests

The test in TASK-2 runs in the normal unit suite and CI. It verifies:

1. A second run with the same library returns `'unchanged'` and leaves `sn:meta.at` as it was, with stored keys sorted as Chrome sorts them.
2. A change to a mirrored group is still written and moves `sn:meta.at`.

The existing sync safety net tests (stale chunks, size limits, empty library, errors, restore offer) and the moved `canonicalJson` tests must still pass. Also run `npm run coverage` (the existing thresholds apply), `npm run typecheck`, `npm run lint` and `npm run build`.

### Manual Verification

1. Load the built extension unpacked in Chrome with **Sync safety net** on in Settings, and save a group.
2. Open the service worker's DevTools console and run `chrome.storage.sync.onChanged.addListener((c) => console.log('sync write', Object.keys(c)))`.
3. Wait about a minute: one `sync write` line appears for the first mirror.
4. Make a library change that doesn't touch the mirrored groups' titles, links or link titles, such as renaming a folder, and wait about a minute: no new `sync write` line appears.
5. Rename a group and wait about a minute: a `sync write` line appears, and Backups shows the mirror as updated just now.
