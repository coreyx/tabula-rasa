# Findings: subfolder-drop e2e tests fail intermittently

## Problem

`e2e/subfolder-drop.spec.ts` fails intermittently in Chromium on Windows. Over 24 runs of the file (6 repeats of 4 tests, one worker), 8 passed and 16 failed, and each of the four tests both passed and failed at least once. A passing test takes about 1.2 s and a failing one times out at about 6 s.

Every failure is the same step. The drop works and the group leaves the source folder. The next line, `open(page, '<destination>')`, clicks the destination folder row and the page does not navigate, so `expect(card(page, '<group>')).toBeVisible()` waits out its 5 s timeout. The failing assertions are at `subfolder-drop.spec.ts` lines 63, 80, 92 and 104.

## Investigation

- A failing run's page snapshot shows the move was saved: the Sub folder's count is 1, the "Dropped." status is announced and Undo is enabled. The page is still on the old folder, so the click that should have opened the destination did nothing.
- `src/ui/dnd/DndProvider.tsx` has no click handling of its own. Drag is handled by `@dnd-kit/core` 6.3.1 through its `PointerSensor`.
- In that library, `handleStart` adds a capture-phase `click` listener on the document that calls `stopPropagation`, so the click that ends a drag does not reach the element under the pointer (`node_modules/@dnd-kit/core/dist/core.esm.js:1506`). After the drag ends, `detach()` removes document listeners with `setTimeout(this.documentListeners.removeAll, 50)` (line 1479). Clicks are therefore swallowed for 50 ms after every drag.
- In the test, `await page.mouse.up()` is followed by `await expect(card(...)).toHaveCount(0)`, which passes at once, and then the destination click. When that click lands inside the 50 ms it is swallowed. When the assertion happens to take longer than 50 ms it lands after and works. That matches the mix of 1.2 s passes and timeouts.
- Confirmation: a temporary copy of the spec with `await page.waitForTimeout(100)` after each `page.mouse.up()` passed 32 of 32 runs (8 repeats of 4 tests). The unmodified file passed 8 of 24. The temporary copy was deleted.

## Root Cause(s)

The tests click the destination folder row less than 50 ms after releasing the drag, inside the window where `@dnd-kit/core` deliberately swallows clicks.

```mermaid
sequenceDiagram
    participant T as Test
    participant D as dnd-kit PointerSensor
    participant UI as Folder row
    T->>D: mouse.up (drag ends)
    D->>D: keep click-swallowing listener for 50 ms
    T->>T: expect(card).toHaveCount(0) passes at once
    T->>UI: click destination row
    alt click within 50 ms
        D--xUI: click stopped, page does not navigate
        T->>T: toBeVisible times out after 5 s
    else click after 50 ms
        D->>UI: click delivered
    end
```

This is a test timing problem, not a product bug. The behavior is the library's intended one, and a person cannot release a drag and click a different spot within 50 ms. No library or app code needs to change.

## Recommended Fix

In `e2e/subfolder-drop.spec.ts`, wait for the drag to finish before clicking the destination. Options:

- Wait for the announcement `Dropped.` (the live region `status`) or for the `is-dragging` class to leave `<body>` (`DndProvider.tsx` removes it on drag end). Neither covers the extra 50 ms by itself.
- The simplest reliable option is a short fixed wait (100 ms) after each `mouse.up()`, in one helper such as `drop(page)`, with a comment citing the library's 50 ms click guard.

The fix must be checked with a repeat run (`--repeat-each=20`).

A separate fix is still open: `native-messaging.spec.ts:44` fails only on Windows, because Chromium there reads native host manifests from the registry. It should skip itself on Windows as `agent-access.spec.ts` does.

## Result of the fix

The `drop(page)` helper in `e2e/subfolder-drop.spec.ts` (release, then wait 100 ms) was checked with `--repeat-each=20 --workers=1` on Windows, Node 22: 80 of 80 runs passed, against 8 of 24 before. A full `npm run e2e` then had 41 passed, 3 skipped (the two Windows-only `agent-access` tests and the profile host test in `native-messaging.spec.ts`) and 0 failed.
