# Walkthrough: Browser tests that only failed on Windows

Three browser tests failed when `npm run e2e` ran on Windows, and none was a product bug. The two sub-folder drop tests failed at random because they clicked a folder row inside the drag library's 50 ms click guard. The native host test could never pass on Windows. Now the drop tests wait out the guard and the native host test skips itself on Windows, so a full run is green. Only tests changed; nothing under `src/` did.

## What Was Implemented

### 1. Drop tests (`e2e/subfolder-drop.spec.ts`)
- **`drop(page)` helper**: releases the mouse and waits 100 ms. `@dnd-kit/core` swallows clicks for 50 ms after a drag ends, so the click that opens the destination folder was lost when it came straight after the release. All four tests that release a drag use the helper, with a comment explaining why.

### 2. Native host test (`e2e/native-messaging.spec.ts`)
- **`the service worker can reach a native host in the profile`** skips itself on Windows, with the same reason `agent-access.spec.ts` gives: Chromium on Windows reads native host manifests from the registry, not the profile folder. Only that test is skipped; the other test in the file runs everywhere. The condition is `win32` only, so Linux CI still runs it.

### 3. Findings
- **`investigations/subfolder-drop-flaky-e2e/findings.md`** records the diagnosis, the evidence and the result.

## Verification & Test Results

Run on Windows, Node 22.23.5.

### Automated Tests
- `npm run e2e -- e2e/subfolder-drop.spec.ts --repeat-each=20 --workers=1`: **80 of 80 passed**. Before the change the same file passed 8 of 24 (6 repeats of 4 tests).
- Before writing the fix, a temporary copy of the spec with a 100 ms wait passed 32 of 32, which confirmed the cause. The copy was deleted.
- `npm run typecheck`, `npm run lint` and `npm run build`: **Passed**.

### Regression Testing
- Full `npm run e2e` after both changes: **41 passed, 3 skipped, 0 failed**. The skips are the two `agent-access.spec.ts` tests (which skip themselves on Windows) and the native host test. The axe accessibility tests (light and dark theme) and the 20,000-tab speed test passed.
- Before the change the full run had 39 passed, 2 skipped and 3 failed (these three tests).

## Manual Verification

None; the change is limited to tests.

CI on Linux, checked after the merge: the first runs on the recreated repository (on the pull request that added a `workflow_dispatch` trigger to `ci.yml`) passed both jobs, `build` and `e2e`. `native-messaging.spec.ts:44` ran and passed there, and so did `subfolder-drop`.

## Follow-ups
- Done: GitHub Actions had not run on the recreated repository. The API reported Actions as enabled and the workflow as active, but the Actions tab did not show the Actions interface. After the repository's Actions permissions were set again through the API (enabled, all actions allowed), the tab showed the interface, and the pull request that added `workflow_dispatch` started the first runs.
- The 100 ms wait is a fixed pause rather than a wait on a signal, because the drag library offers none for the end of its click guard. If the library changes the guard, the helper's comment names the number to revisit.
- The five `mcp/` unit test files that fail on Windows (27 tests) are not part of this change. They pass on Linux CI.
