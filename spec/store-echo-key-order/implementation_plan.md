---
status: approved
---

# Recognize the store's own saves when Chrome sorts their keys

`Store` compares what it wrote with what comes back using `JSON.stringify`. Chrome's storage returns objects with their
keys sorted, so no echo of a save is recognized: the saving page reloads its own change as an `external` one, and two
quick saves can briefly restore the older value. The fix is to compare with `canonicalJson`, which ignores key order.

**Related documents**
- [Sync safety net key order, the same flaw elsewhere](../sync-safety-net-key-order/implementation_plan.md)

## User Review Required

> [!NOTE]
> `canonicalJson` does more work than `JSON.stringify`, and the store runs it on every value it writes, including the
> undo history.

## Open Questions

None at this time.

## Proposed Changes

### Tests

#### [MODIFY] `src/core/__tests__/store.test.ts`
- [ ] **TASK-1:** Add two tests, failing before the fix, with the fake storage's `sortKeys` on (off again after each).
  - Stores `a` and `b`: `a` renames a folder twice, then a group twice, without waiting. After a tick `a` has the second
    names and emitted no `external`; `b` has the same names and did get `external`.
  - With the library loaded, `refresh()` resolves false: revision unchanged, no events, same group objects. After
    another page changes one group, `refresh()` resolves true and only that group gets a new object.

### Store

#### [MODIFY] `src/core/store.ts`
- [ ] **TASK-2:** Use `canonicalJson` from `./json` in `noteOwnWrite`, `isOwnEcho`, the record and group compares in
  `onExternalChange`, and `doRefresh`.
  - Say in the comment on `ownWrites` that Chrome's echo has sorted keys.
  - `trimUndo` keeps `JSON.stringify`: it measures size, and key order does not change the length.

### Changelog

#### [MODIFY] `CHANGELOG.md`
- [ ] **TASK-3:** Add a line under Unreleased > Fixed.

## Verification Plan

### Automated Tests
1. The two new tests fail before TASK-2 and pass after it.
2. The existing store and agent service tests still pass.
3. `npm run coverage`, `npm run typecheck`, `npm run lint` and `npm run build` pass.

### Manual Verification
1. Load `dist/` in Chrome, open the dashboard and rename a folder twice quickly. The name never flicks back.
