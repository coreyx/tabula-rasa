# Walkthrough: Connector tests that run on Windows

27 connector tests in five `mcp/` files failed when `npm test` ran on Windows and passed on Linux. The connector's code was not at fault: it already uses a named pipe on Windows. The tests built Unix socket file paths on every platform, which Windows cannot listen on. Now the tests use a named pipe there, the few checks that only make sense for POSIX files or the POSIX launcher are guarded, and a new CI job runs the connector's tests on Windows. Tests and CI only; nothing under `mcp/src` outside `__tests__/` changed.

## What Was Implemented

### 1. Named pipes in tests (`mcp/src/__tests__/`)
- **`endpoint.ts`** (new): `testEndpoint(dir, name)` gives a unique named pipe on Windows (no socket folder, as `paths.ts` does) and a socket file in a `sock/` folder elsewhere. `flatEndpoint(dir, name)` is the same for tests that listen themselves and have no folder to create: a socket file directly in `dir` on Linux and macOS, a pipe on Windows.
- **`harness.ts`, `host.test.ts`, `link.test.ts`**: use the helpers wherever a test built a `.sock` path (22 tests).

### 2. Checks that only apply to POSIX
- **`host.test.ts`**: "leaves when Chrome closes stdin" removed and checked a socket file; it now does that only when the test has a socket folder (a pipe has no file).
- **`link.test.ts`**: a scripted host closed with `destroy()` right after writing its replies, which can drop them on a Windows pipe. It uses `end()`, which flushes first.
- **`install.test.ts`**: the file-mode checks and the run of the POSIX launcher script are guarded for Windows. The rest of those two tests still runs there, so the installer's POSIX code keeps its coverage. The Windows `.cmd` launcher keeps its own test.

The plan expected whole tests to be skipped (five of them). Fewer were needed: the stale-socket test and "never a network port" test pass on a pipe unchanged, and the install tests keep running with only their POSIX checks guarded.

### 3. CI (`.github/workflows/ci.yml`)
- A `windows` job on `windows-latest`, Node 22, runs `npm ci` and `npm test -- mcp`. The coverage thresholds stay on the Linux run.

## Verification & Test Results

### Automated Tests
Windows, Node 22.23.5:
- `npm test -- mcp`: 70 passed, 10 skipped, 0 failed (was 27 failed).
- Full `npm test`: 798 passed, 8 skipped, 0 failed. Typecheck and lint: **Passed**.

Linux, `node:22` container, the same image CI uses:
- `npm run coverage`: 67 test files, 806 tests passed, thresholds met (`mcp/src` functions 93.06%).

CI on the pull request: `build`, `e2e` and the new `windows` job all **passed**.

### Regression Testing
- The first CI run of this change **failed on Linux**. `testEndpoint` put the socket in a `sock/` folder, and six tests (the `link` tests and the "address taken" host test) listen directly and never create it, so they failed with `EACCES`. I had only run the tests on Windows. `flatEndpoint` fixed it, and I ran the Linux suite in a container before pushing again.
- `npm run coverage` run on Windows still reports `mcp/src` function coverage under 90% (88.11%). That is not from this change: the end-to-end integration test (`integration.test.ts`) already skips itself on Windows, and it covers much of `cli.ts` and `host.ts`. The thresholds apply to the Linux run, which meets them.

## Manual Verification

None; the change is limited to tests and CI.

## Follow-ups
- The end-to-end integration test (`integration.test.ts`) skips itself on Windows. Making it run there would cover the launcher and the host process on the platform most users have, and would let the Windows job check coverage too.
- The Windows job runs the connector's unit tests only. The browser tests that need a real native host (`agent-access.spec.ts`, `native-messaging.spec.ts:44`) skip themselves on Windows because Chromium reads host manifests from the registry there.
