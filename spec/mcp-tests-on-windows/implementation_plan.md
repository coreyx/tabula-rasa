---
status: approved
---

# Connector tests: run on Windows

27 tests in five `mcp/` test files fail when `npm test` runs on Windows, and they pass on Linux CI. None of the failures points at the connector: its code already uses a named pipe on Windows (`mcp/src/paths.ts`, `mcp/src/host.ts`). The failures come from the tests, which build Unix socket file paths on every platform and which run a POSIX launcher script. This plan makes the tests use a named pipe on Windows and skips only the tests that are about POSIX socket files or the POSIX launcher, so `npm test` is green on a Windows machine and still checks the same things on Linux.

**Related documents**
- [Agent access spec: walkthrough](../mcp-server/walkthrough.md)
- [Agent connect spec: walkthrough](../agent-connect-after-permission/walkthrough.md), which lists these failures as a follow-up

## User Review Required

> [!NOTE]
> Test-only change: nothing under `mcp/src` other than `__tests__/` changes, and nothing changes for users.

> [!NOTE]
> What the 27 failures are, from a Windows run on Node 22:
> - 22 tests (`host.test.ts`, `link.test.ts`, `server.test.ts`, two in `cli.test.ts`) listen on `...\h.sock` or `...\tabula-rasa-mcp.sock`. Windows can't listen on a file path (`EACCES`, `ENOENT`) and the tests then time out after 5 s.
> - 3 tests in `host.test.ts` (to be confirmed by the first run after TASK-1) check things only a socket file has: a stale socket file left by a crashed host is removed, the file exists, its mode is `0600`. A named pipe has none of these.
> - 2 tests in `install.test.ts` run the POSIX launcher script, which Windows can't execute (`spawnSync ... ENOENT`). The Windows `.cmd` launcher already has its own passing test.

## Open Questions

1. (Settled: yes, as recommended; see TASK-3.) Should CI get a Windows job for the connector's unit tests (`mcp/` only, on `windows-latest`), so these tests can't rot again? It adds a few minutes to a run and no cost on a public repository. **Recommendation:** yes, as a separate small job, because the Windows path is the one nobody exercises otherwise.

## Proposed Changes

### Test helpers

#### [MODIFY] `mcp/src/__tests__/harness.ts`, `host.test.ts`, `link.test.ts`

- [ ] **TASK-1:** Add one helper that returns where a test listens: a file path under the test's temporary folder on Linux and macOS, and a unique named pipe (`\.\pipe\tabula-rasa-test-<random>`) on Windows, with `socketDir` null there, as the connector's own `paths.ts` does. Use it everywhere a test builds a `.sock` path (`tempInstall` in the harness, `setup` and the `taken.sock` and `missing` cases in `host.test.ts`, the `h.sock` in `link.test.ts`). Check: on Windows, `host`, `link`, `server` and `cli` tests pass, except the three named in TASK-2.

### Tests about POSIX-only behavior

#### [MODIFY] `mcp/src/__tests__/host.test.ts`, `install.test.ts`

- [ ] **TASK-2:** Skip on Windows, each with its reason, the tests that cannot apply to a named pipe: the three that remove, check or set the mode of a socket file in `host.test.ts` (stale socket file removal, the file's existence, its `0600` mode), and the two in `install.test.ts` that run the POSIX launcher. Use `it.skipIf(process.platform === 'win32')` with a comment naming the reason. Every skipped test keeps running on Linux. The Windows launcher keeps its existing test.

### Keeping it working

#### [MODIFY] `.github/workflows/ci.yml` (if Open Question 1 is a yes)

- [ ] **TASK-3:** Add a `windows` job on `windows-latest` that runs `npm ci` and the `mcp/` unit tests (`npm test -- mcp`) on Node 22, so a change that breaks the Windows path shows up in CI. Does not run the browser tests.

## Verification Plan

### Automated Tests

1. On Windows, Node 22: `npm test -- mcp` has no failures. The skipped tests are listed with their reasons.
2. `npm test` (all unit tests) and `npm run coverage` pass, with the coverage thresholds still met. The skipped tests don't lower coverage on Linux CI, where they run.
3. `npm run typecheck` and `npm run lint` pass.
4. CI on Linux still passes (`build` and `e2e` jobs), and the new `windows` job (if added) passes.

### Manual Verification

None. The change is limited to tests and, if approved, the CI file.
