# Walkthrough: Agent access

AI agents on the same computer can now read and organize the Tabula Rasa library through a local MCP connector in
`mcp/`, which talks to the extension through Chrome's native messaging. Every agent change is snapshotted first,
checked after it is written, and rolled back if anything goes wrong; the user sees each change, can undo it, and can
restore the library to before any change while its snapshot is kept.

## What Was Implemented

### 1. Shared protocol and pure logic (`src/agent/`)
- **`protocol.ts`**: the protocol version, message envelopes, error codes, size limits and the fixed table of ten
  tools with the access level each needs. Requests name a tool from this table, never code.
- **`schemas.ts`**: zod schemas for every tool's input, the batch operations and every result. The connector builds
  each tool's MCP `outputSchema` from the result schemas, so agents that write code against the tools get exact types.
- **`batch.ts`**: a pure engine that turns one batch of operations into one new library state, resolving temporary
  references between operations and counting what changed. A batch that fails part way changes nothing.
- **`read.ts`**: the overview, paged group lists with cursors, group details and search, each tied to the library's
  revision.

### 2. Library core (`src/core/`)
- **`store.ts`**: a revision counter, `refresh()` to read what is stored now, and a tag on undo entries so an agent's
  change can be found and undone on its own.
- **`settings.ts`**: `agentAccess` (Off, Read only, Read and change; Off by default) and `agentSnapshotLimit`.
- **`agentlog.ts`**: the activity log of agent requests, capped at 200 entries.
- **`snapshots.ts`**: an `agent` snapshot reason with a label and the agent's name, kept to their own limit so agent
  activity never pushes out other snapshots.

### 3. Extension service (`src/background/agent/`)
- **`connection.ts`**: opens the native port while agent access is on, says hello with the protocol version,
  reconnects, and publishes the connector's status for Settings.
- **`service.ts`**: checks every request and its access level, runs reads inside the store's queue, and runs changes
  through the pipeline: check the revision, plan the change, snapshot, write, read back, and roll back on failure. If
  the rollback itself fails, agent changes pause until the user restores or dismisses. Undo and restore go through the
  same pipeline.
- **`tabs.ts`**: lists open tabs for agents and saves chosen tabs into the library with the existing save code,
  respecting excluded sites.

### 4. Connector (`mcp/`)
- **`host.ts`, `framing.ts`**: the native messaging host Chrome starts. It relays between Chrome and a local socket
  or named pipe that only the user can open, checks a per-install secret, and serves any number of agents at once.
- **`server.ts`, `cli.ts`**: the MCP server an agent starts over stdio, with the ten tools, typed results and
  timeouts; plus `host`, `install`, `uninstall`, `status` and `--version`.
- **`install.ts`, `paths.ts`**: copies the bundle to the user's own folder, writes the launcher and the host manifest
  for this extension only (and the registry key on Windows), creates the secret, and prints MCP configurations,
  including one for agents in WSL.
- **`vite.mcp.config.ts`**: builds the connector into one Node bundle; `npm run mcp:install` and `npm run
  mcp:uninstall` wrap it.

### 5. User interface (`src/ui/`)
- **`views/AgentAccessSection.tsx`**: the Agent access section in Settings: the access level (asking Chrome for the
  native messaging permission), the connector status with Check again, the extension ID and install command, how many
  agent snapshots to keep, and Recent agent changes with Restore to before this and Clear log.
- **`components/AgentToast.tsx`**: a notice for each new agent change on the dashboard and in the side panel, with
  Undo while that change is still the newest.
- **`components/AgentRecoveryNotice.tsx`**: the banner shown when a change could not be rolled back, with Restore and
  Dismiss.
- **`views/BackupsView.tsx`**: agent snapshots read "Before an agent change" with the agent's name and summary.

### 6. A fix found by the browser test
- **`service.ts`**: real Chrome hands stored objects back with their keys sorted, so comparing the written value with
  the read-back value as plain JSON made every change look like a failed write, and the rollback check failed the same
  way. The comparison now ignores key order (`canonicalJson`). The test fake (`test/chrome-fake.ts`) can store objects
  the same way, and the agent and connector tests turn that on.

### 7. Documentation
- **`README.md`**: an Agent access section (setup, MCP configurations including WSL, access levels and tools,
  snapshots, undo and restore). The Settings section links to it.
- **`CHANGELOG.md`**: an entry under Unreleased.

## Verification & Test Results

### Automated Tests
Full suite (`npm run coverage`, 67 files, 802 tests): **Passed**, with all coverage thresholds met.

| Area | Lines | Branches | Threshold (lines / branches) |
|---|---|---|---|
| `src/agent` | 98.6% | 91.3% | 90% / 85% |
| `src/background` (incl. `agent/`) | 97.4% | 92.3% | 90% / 85% |
| `src/core` | 96.9% | 93.4% | 90% / 85% |
| `mcp/src` | 97.1% | 93.1% | 90% / 85% |

- Connector integration test (`mcp/src/__tests__/integration.test.ts`): builds the bundle, installs it into a
  temporary home, and runs the real host and server processes against the extension service. Read and batch through
  both hops, two agents in turn with their own snapshots and undo entries, a missing secret, Chrome closed, a protocol
  mismatch, and no network sockets opened: **Passed**. It first failed under coverage because the test connected
  before the socket was listening; the test now waits for the socket file.
- Browser test (`e2e/agent-access.spec.ts`, Chromium in CI): the status reaches Connected, a batch appears in two open
  dashboards within a second and the notice's Undo reverts it in both: **Failed at first** with `recovery-needed`,
  which exposed the key-order bug above. After the fix: **Passed**.
- Speed on 20,000 tabs through both hops, in CI: library overview about 110 ms and a 200-group page about 113 ms,
  against a 500 ms budget: **Passed**.
- Typecheck, lint, the string catalogue check, the extension build and the connector build (`--version` prints
  0.1.0): **Passed**.

### Regression Testing
- CI on the last commit: the build job passed, and 43 of 44 browser tests passed first time. `save-menu-default.spec.ts`
  ("a stored Save all tabs choice is kept") failed once and passed on retry.
- Two browser tests that predate this spec are flaky in CI and failed both attempts on some commits in this series:
  `perf.spec.ts` (20,000 tabs render, close to its time limit) and `subfolder-drop.spec.ts` ("a sub-folder row still
  takes a group after its parent folder was opened and left"). Neither touches agent code, and both pass on other
  runs of the same code.

## Manual Verification
Do these on your own computer with Chrome and Node.js 22 or later:
1. Build and load `dist/` unpacked (`npm ci`, `npm run build`), or reload the extension if it is already loaded.
2. Open Settings, find Agent access, and copy the install command. Run it in the repository folder. It should print
   the install folder and an MCP configuration.
3. Choose Read and change. Chrome asks for permission to talk to the connector; allow it. The status should read
   "Waiting for an agent".
4. Add the printed configuration to an agent (for example Claude Code) and start it. The status should read
   "Connected" with the agent's name.
5. Ask the agent to describe your library, then to make a small change such as creating a group. A notice with Undo
   should appear on the dashboard; press Undo and check the group is gone.
6. Ask for another change, then open Settings, Recent agent changes, and use Restore to before this on it. Check the
   library is back, and that Backups lists "Before an agent change".
7. Set the level to Read only and ask the agent for a change: it should be refused and nothing should change.
8. Optional, on Windows with WSL: install from Windows, give an agent in WSL the WSL configuration the installer
   printed, and repeat step 4.
9. Run `npm run mcp:uninstall` when you're done trying it, if you don't want to keep it.

## Follow-ups
- Two older pieces of code compare stored values with in-memory ones as plain JSON, as the agent read-back did:
  `Store` deciding whether a storage change is its own echo, and the sync safety net deciding whether its mirror is
  unchanged. With Chrome's sorted keys these comparisons miss, which likely means an extra state update after each
  save and a sync write when nothing changed. Both predate this spec; each would be its own fix spec.
- The flaky `perf.spec.ts`, `subfolder-drop.spec.ts` and `save-menu-default.spec.ts` browser tests.
- The connector reports "Waiting for an agent" a moment before its socket is listening. An agent that starts in that
  moment fails to connect and has to try again.
