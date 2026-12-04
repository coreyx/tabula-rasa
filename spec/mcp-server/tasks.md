---
status: approved
---

# Implementation Tasks: Agent Access

This document defines the implementation plan as a numbered checklist. Each task is linked to one or more acceptance criteria from [`requirements.md`](./requirements.md). The design is in [`design.md`](./design.md) and the stack in [`tech.md`](./tech.md).

## Task List

### Milestone 1: The shared core is proven

The browser facts the design rests on are confirmed, and batches and reads work as pure functions with tests.

- [x] **TASK-1: Confirm the native messaging permission and a test host**
  - **Associated Acceptance Criteria**: none (confirms the platform facts the design depends on)
  - **Concrete Steps**:
    1. Add `nativeMessaging` to `optional_permissions` in `manifest.json` and check that Chrome loads the extension without a warning; if Chrome refuses it as optional, move it to `permissions` and note the outcome in the task's commit message.
    2. Add a Playwright fixture that writes a host manifest for a tiny echo host into the test profile's `NativeMessagingHosts` folder, and a smoke test that the extension's service worker can `connectNative` to it and get an echo back.

- [x] **TASK-2: Shared protocol and schemas**
  - **Associated Acceptance Criteria**: `9.3`, `11.2`
  - **Concrete Steps**:
    1. Add `zod` 4 and create `src/agent/protocol.ts`: protocol version, message envelopes, error codes, limits (512 KB request, 500 ops, 50 group ids, page size 500).
    2. Create `src/agent/schemas.ts`: tool input and result schemas and the batch operation union from design.md, with `IdOrRef`.
    3. Unit tests: every operation shape accepted and rejected as expected; unknown tools, wrong types and oversized requests produce `invalid` or `too-large` with the failing path; a different protocol version produces `version-mismatch` naming both versions.

- [x] **TASK-3: Pure batch engine**
  - **Associated Acceptance Criteria**: `4.1`, `4.2`, `4.3`, `4.5`
  - **Concrete Steps**:
    1. Create `src/agent/batch.ts`: assign ids to temporary references, map each operation to its core op, fold over the state, collect counts, `created` and `skipped`.
    2. Never pass `force` to delete ops; reject `locked: false`; reject URL schemes that `normalizeEditedUrl` refuses.
    3. On any `OpError` or reference error, return the operation index and the id or reference that failed, with the input state untouched.
    4. Unit tests for every operation, temporary references across operations, failure at operation 5, dry-run counts, and locked groups surviving group and folder deletes.

- [x] **TASK-4: Pure read helpers**
  - **Associated Acceptance Criteria**: `3.1`, `3.2`, `3.3`, `3.4`, `3.5`
  - **Concrete Steps**:
    1. Create `src/agent/read.ts`: overview (folder tree with parent, depth and counts, tags, unfiled count, totals), group pages with sample tabs and cursors tied to a revision, full groups, and search through the dashboard's search module.
    2. A cursor from another revision returns `conflict`.
    3. Unit tests: counts match the dashboard's helpers; paging returns every group once in manual order; search results match the dashboard for the same query; overview and a 200-group page on a generated 20,000-tab library each finish within 500 ms in Node.

### Milestone 2: The extension answers agents safely

The service worker accepts requests over a native port, snapshots before each change, and rolls back on failure.

- [x] **TASK-5: Store, settings and activity log additions**
  - **Associated Acceptance Criteria**: `1.1`, `4.6`, `10.2`
  - **Concrete Steps**:
    1. `Store`: add `refresh()`, a revision counter and `revision()`, the optional `tag` on undo entries and `lastUndoTag()`.
    2. `settings.ts`: add `agentAccess` (default `off`) and `agentSnapshotLimit` (default 20, 5 to 100), with migration for existing settings.
    3. Create `src/core/agentlog.ts`: append newest first with a cap of 200, list, clear.
    4. Unit tests: `refresh` picks up an external write and bumps the revision; an undo of a tagged entry reverts the whole state with the summary as its label; defaults and bounds of the new settings; log capping.

- [x] **TASK-6: Agent snapshots and their retention**
  - **Associated Acceptance Criteria**: `6.1`, `6.3`
  - **Concrete Steps**:
    1. Add reason `agent` and optional `label` and `client` to snapshots and the snapshot index.
    2. Teach `pruneSnapshots` to trim agent snapshots to their own limit first and count only other snapshots against the existing limit.
    3. Unit tests: 25 agent snapshots with the default limit leave 20, and every automatic and pre-import snapshot survives; an agent snapshot restores like any other.

- [x] **TASK-7: The change pipeline with rollback**
  - **Associated Acceptance Criteria**: `1.2`, `4.4`, `6.2`, `7.1`, `7.2`, `7.5`, `8.3`, `10.3`
  - **Concrete Steps**:
    1. Create `src/background/agent/service.ts` with `AgentService.change()` running the nine steps of design decision 1 inside the store queue.
    2. Rollback: write every library key from the snapshot back, remove `g:` keys it lacks, verify; on failure set `agentLocked` in session storage and refuse changes until cleared.
    3. Log every applied, refused, rolled-back and failed request.
    4. Unit tests against the fake `chrome` storage with injected failures: read only refused, stale revision refused, snapshot failure leaves storage unchanged, write failure rolls back, failed read-back rolls back, failed rollback locks, two concurrent batches each get their own snapshot and undo entry, refusals appear in the log with their code.

- [x] **TASK-8: Reads, undo, restore and the change list in the service**
  - **Associated Acceptance Criteria**: `7.3`, `7.4`
  - **Concrete Steps**:
    1. Dispatch the read tools to `src/agent/read.ts` with the access check, and `list_changes` to the log.
    2. `undo_last_change`: undo only when the newest undo entry carries the change's tag, else `conflict`.
    3. `restore_before_change`: restore the change's snapshot through the change pipeline, so the restore has its own snapshot and undo entry.
    4. Unit tests: undo right after a batch succeeds and is refused after a user edit; restoring before the third most recent change gives that state and Undo reverses it.

- [x] **TASK-9: Open tabs for agents**
  - **Associated Acceptance Criteria**: `5.1`, `5.2`, `5.3`
  - **Concrete Steps**:
    1. Create `src/background/agent/tabs.ts`: list windows and tabs, leaving out Tabula Rasa's own pages.
    2. Extend `saveTabs` with `targetGroupId`, `folderId`, `title` and `close`, reusing eligibility, duplicates and close-after-confirm; route `save_open_tabs` through the change pipeline.
    3. Unit tests: listing; saving three tabs into a new group in a folder; missing tab ids reported as skipped; with close asked for and storage failing, no tab is closed.

- [x] **TASK-10: Native connection and status**
  - **Associated Acceptance Criteria**: `1.1`, `1.4`, `1.5`, `11.2`
  - **Concrete Steps**:
    1. Create `src/background/agent/connection.ts`: connect while access is on, exchange `hello`, track joined and left clients, reconnect with backoff, map Chrome's disconnect messages to statuses, and write `agentStatus` to session storage.
    2. Register its listeners synchronously in `main.ts`; react to `agentAccess` changes by connecting or closing the port and refusing queued requests.
    3. Extend `test/chrome-fake.ts` with a fake native port and unit-test every status transition, the version mismatch reply, and Off closing the connection.

### Milestone 3: The connector works end to end

An agent can start the connector and reach the extension through the local pipe.

- [x] **TASK-11: Connector framing, pipe and host role**
  - **Associated Acceptance Criteria**: `9.1`, `9.2`, `9.4`
  - **Concrete Steps**:
    1. Create `mcp/src/framing.ts` (4-byte length framing, NDJSON lines) and `mcp/src/paths.ts` (install folder, pipe or socket path, manifest location per OS).
    2. Create `mcp/src/host.ts`: read native messages on stdin, write on stdout, listen on the pipe or socket, require the secret before relaying, tag requests with client ids, report joins and leaves, exit when Chrome closes stdin, report `busy` if the pipe is taken.
    3. Unit tests: framing round trips and partial reads; a connection without the secret is closed without a reply; socket folder and secret file modes on Linux; no listening TCP or UDP port.

- [x] **TASK-12: MCP server role**
  - **Associated Acceptance Criteria**: `9.3`, `11.1`, `11.3`
  - **Concrete Steps**:
    1. Add `@modelcontextprotocol/sdk` 1.32.x and create `mcp/src/server.ts` with the ten tools from design.md, their descriptions (including the safety notes), the shared input schemas, and an `outputSchema` with `structuredContent` results for every tool.
    2. Connect to the pipe per call when not connected; map errors to tool results with codes and a sentence on what to do; 30 s timeout with no resend of changes.
    3. Create `mcp/src/cli.ts` with `serve` (default), `host`, `install`, `uninstall` and `status`.
    4. Unit tests with the SDK's in-memory client: tools listed with Chrome closed, `not-connected` with a sentence, malformed input refused before it is relayed, a timed-out change not resent.

- [x] **TASK-13: Build and installer**
  - **Associated Acceptance Criteria**: `2.1`, `2.2`, `2.3`, `2.4`, `2.5`
  - **Concrete Steps**:
    1. Add `vite.mcp.config.ts` and `npm run build:mcp` producing `dist-mcp/tabula-rasa-mcp.mjs`; add `npm run mcp:install` and `mcp:uninstall`.
    2. Create `mcp/src/install.ts`: copy the bundle, write the launcher with the absolute Node path, the host manifest with only this extension's origin, the Windows registry key through `reg.exe`, and the secret; print MCP configurations, including the WSL variant on Windows. Uninstall removes all of it.
    3. Unit tests with a temporary home folder and a stubbed `reg.exe`; manual check on Windows that Chrome starts the host and the status reaches "Waiting for an agent".
    4. Add the connector build and its tests to `.github/workflows/ci.yml`.

### Milestone 4: Users see and control agent access

- [x] **TASK-14: Agent access settings section**
  - **Associated Acceptance Criteria**: `1.3`, `1.4`, `2.4`, `7.3`, `8.1`
  - **Concrete Steps**:
    1. Create `src/ui/views/AgentAccessSection.tsx` in `SettingsView`: level with the permission request, status line with "Check again", extension ID and install command with a copy button, agent snapshot limit, recent changes with "Restore to before this", and "Clear log".
    2. Add strings to `_locales/en` and run the i18n check.
    3. Component tests for each control and status, and an accessibility check.

- [ ] **TASK-15: Toast, Backups labels and recovery notice**
  - **Associated Acceptance Criteria**: `6.1`, `7.5`, `8.2`
  - **Concrete Steps**:
    1. Create `src/ui/components/AgentToast.tsx`: on a new applied log entry, show the agent and summary with Undo in the dashboard and side panel.
    2. Show agent snapshots in `BackupsView` with their agent name and summary.
    3. Show the recovery notice while `agentLocked` is set, with Restore and Dismiss.
    4. Component tests for each.

### Milestone 5: Verified end to end

- [ ] **TASK-16: Connector integration test**
  - **Associated Acceptance Criteria**: `9.1`, `9.2`, `10.3`, `11.1`, `11.2`
  - **Concrete Steps**:
    1. A Node test that starts the built bundle as `host` with a scripted fake extension on its stdio and two `serve` processes driven by the SDK client.
    2. Cover: a read and a batch through both hops, two agents in turn, a connection without the secret, Chrome closed, protocol mismatch, and no listening ports.

- [ ] **TASK-17: End-to-end test in Chromium**
  - **Associated Acceptance Criteria**: `2.2`, `3.5`, `8.2`, `10.1`
  - **Concrete Steps**:
    1. A Playwright test that installs the connector into the test profile, turns agent access on, and drives tool calls through the SDK client.
    2. Check: the status reaches "Connected", a batch appears in two open dashboards within one second, the toast's Undo reverts it, and overview and a 200-group page answer within 500 ms on the 20,000-tab fixture.

- [ ] **TASK-18: Coverage and documentation**
  - **Associated Acceptance Criteria**: none (coverage targets and user documentation)
  - **Concrete Steps**:
    1. Reach 90% line coverage on `src/agent`, `src/background/agent` and the changed parts of `src/core`, and 80% on `mcp/src`; add the thresholds to the Vitest configuration.
    2. Add an "Agent access" section to the README: what it does, the install command, example MCP configurations (including WSL), the access levels, snapshots and how to undo or restore.
    3. Add a CHANGELOG entry.
