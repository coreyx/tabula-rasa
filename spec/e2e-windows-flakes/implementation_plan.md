---
status: approved
---

# Browser tests: stop two kinds of failure that only show on Windows

Three browser tests fail when `npm run e2e` runs on Windows, and none of them points at a product bug. Two tests in `e2e/subfolder-drop.spec.ts` fail at random because they click a folder row less than 50 ms after a drop, inside the window where the drag library swallows clicks. One test in `e2e/native-messaging.spec.ts` can never pass on Windows because Chromium there reads native host manifests from the registry, not the profile folder. This plan fixes the first and skips the second on Windows, so a red run means something again.

**Related documents**
- [Findings: subfolder-drop flaky e2e](../../investigations/subfolder-drop-flaky-e2e/findings.md)
- [Agent access spec: walkthrough](../mcp-server/walkthrough.md), which already notes `subfolder-drop` as flaky and the Windows skip in `agent-access.spec.ts`

## User Review Required

> [!NOTE]
> Test-only change: no source file under `src/` changes, and nothing changes for users. The drag library's 50 ms click guard is intended behavior and stays.

> [!NOTE]
> The failures appeared in four of the file's tests (all four were seen failing in repeat runs), so the helper is used by every test in `subfolder-drop.spec.ts` that releases a drag, not only the two seen failing in the first run.

## Open Questions

None at this time.

## Proposed Changes

### Browser tests

#### [MODIFY] `e2e/subfolder-drop.spec.ts`

- [x] **TASK-1:** Add a `drop(page)` helper that does `page.mouse.up()` and then waits 100 ms, with a comment saying why: `@dnd-kit/core` swallows clicks for 50 ms after a drag ends, so a click right after a drop is lost. Use it in place of each bare `page.mouse.up()`. Check by running the file with `--repeat-each=20 --workers=1` on Windows: all runs pass (the file passed 8 of 24 before the change).

#### [MODIFY] `e2e/native-messaging.spec.ts`

- [ ] **TASK-2:** Skip `the service worker can reach a native host in the profile` on Windows, with the same reason `agent-access.spec.ts` gives (Chromium on Windows reads host manifests from the registry, not the profile). Skip that one test, not the whole file, so the other tests in the file still run. Check on Windows that it reports as skipped, and that on Linux CI it still runs (the condition is `process.platform === 'win32'` only).

### Notes

#### [MODIFY] `investigations/subfolder-drop-flaky-e2e/findings.md`

- [ ] **TASK-3:** Add the new findings file to the repo in this branch (it is already written) and, once TASK-1 is verified, add a line to it recording the repeat-run result.

## Verification Plan

### Automated Tests

1. `npm run e2e -- e2e/subfolder-drop.spec.ts --repeat-each=20 --workers=1`: all 80 runs pass.
2. `npm run e2e` in full on Windows, Node 22: no failures; `native-messaging` and `agent-access` skipped tests are reported as skipped with their reasons; accessibility and speed tests still pass.
3. `npm run typecheck` and `npm run lint` pass.
4. CI on Linux (once it runs on the repo): `native-messaging.spec.ts:44` still runs and passes, and `subfolder-drop` passes.

### Manual Verification

None. The change is limited to tests.
