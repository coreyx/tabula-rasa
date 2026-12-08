# Walkthrough: store echo key order

The store now recognizes the echoes of its own saves when storage hands objects back with their keys sorted, as Chrome
does. A page no longer reloads its own change as another page's, and `refresh()` no longer reports a change where only
the key order differs.

## What Was Implemented

### 1. Store
- **`src/core/store.ts`**: `noteOwnWrite`, `isOwnEcho`, the record and group compares in `onExternalChange`, and
  `doRefresh` use `canonicalJson`. `trimUndo` still uses `JSON.stringify`, because it only measures size.

### 2. Tests
- **`src/core/__tests__/store.test.ts`**: two tests with the fake storage's `sortKeys` on. The `refresh()` test has the
  store save a folder and a group first: a library that was only loaded already has sorted keys in memory, so it would
  not have failed before the fix.

## Verification & Test Results

### Automated Tests
- The two new tests failed before the fix and pass after it: **Passed**
- Store, agent and agent service tests (9 files, 194 tests): **Passed**
- `npm run typecheck`, `npm run lint`, `npm run build`: **Passed**
- `npm run coverage` on Windows: 858 tests pass, but it **exits 1** on the `mcp/src` function threshold (88.11% of 90%).
  Unchanged `main` fails the same way with the same figure. CI measures coverage on Linux.

### Regression Testing
- `npm run e2e`: 41 passed.

### Cost
Timed in Node on an undo history at about the 5 MB cap: `canonicalJson` took 21 ms against 6 ms for `JSON.stringify`
(4 ms against 1 ms at 0.9 MB). A save runs it twice on the undo history.

## Manual Verification
Not done. Load `dist/` in Chrome, open the dashboard and rename a folder twice quickly: the name should never flick back.

## Follow-ups
The plan put the changelog line under Unreleased. It was then moved under 1.0.0, because 1.0.0 is being released again
with this fix.
