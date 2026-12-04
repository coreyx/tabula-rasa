---
status: approved
---

# Agent Access Design

## Summary
Three parts. **Shared** (`src/agent/`): the wire protocol, error codes, zod schemas for every tool, and a pure batch engine that turns a list of operations into one new `LibraryState` with the existing ops. **Extension** (`src/background/agent/`): opens the native port while agent access is on, checks each request, runs it in the service worker's `Store` with a snapshot before and verification and rollback after, logs it, and publishes status for the Settings screen. **Connector** (`mcp/`): one Node bundle that is either the native messaging host (Chrome starts it; it relays between Chrome and a local pipe) or the MCP server (an agent starts it; it exposes the tools and relays calls to the pipe), plus its installer.

## Architecture
```mermaid
flowchart LR
  subgraph agentside[Agent process tree]
    agent[MCP client e.g. Claude Code] -- stdio MCP --> serve[tabula-rasa-mcp serve]
  end
  subgraph conn[Connector, same OS as Chrome]
    serve -- NDJSON over named pipe / unix socket + secret --> host[tabula-rasa-mcp host]
  end
  subgraph chrome[Chrome]
    host -- native messaging stdio --> port[runtime.connectNative port]
    port --> svc[AgentService in service worker]
    svc --> batch[src/agent/batch.ts pure engine]
    batch --> ops[src/core/ops.ts]
    svc --> store[Store apply / refresh / undo]
    svc --> snaps[snapshots.ts agent snapshots]
    svc --> log[(agentLog)]
    svc --> status[(session: agentStatus)]
    store --> storage[(chrome.storage.local)]
    storage -- onChanged --> pages[dashboard / side panel / popup]
    status --> settingsui[Settings: Agent access]
    log --> settingsui
    log --> toast[Agent change toast with Undo]
  end
```
- Chrome starts one `host` process per `connectNative` call and keeps it while the port is open; the open port keeps the service worker alive.
- Each agent starts its own `serve` process. Any number of `serve` processes can connect to one `host`; the host tags each request with a client id and routes replies back.
- From WSL, the agent's MCP config starts the Windows `node.exe` with the Windows path to the bundle; WSL interop carries stdio, so `serve` runs on Windows next to Chrome and the pipe never crosses the WSL boundary.

### Files
| Path | Role |
|---|---|
| `src/agent/protocol.ts` | Protocol version, message envelopes, error codes, limits |
| `src/agent/schemas.ts` | zod schemas: tool inputs, batch operations, results |
| `src/agent/batch.ts` | Pure: resolve temp refs, apply ops, count effects, dry run |
| `src/agent/read.ts` | Pure: overview, group pages with cursors, search adapter, revision helpers |
| `src/core/agentlog.ts` | `agentLog` key: append (cap 200), list, clear |
| `src/core/snapshots.ts` | + reason `agent`, optional `label` and `client`, separate retention for agent snapshots |
| `src/core/store.ts` | + `refresh()`, revision counter, optional `tag` on undo entries |
| `src/core/settings.ts` | + `agentAccess: 'off' \| 'read' \| 'write'`, `agentSnapshotLimit` |
| `src/background/agent/connection.ts` | `connectNative` lifecycle, hello, reconnect, status in session storage |
| `src/background/agent/service.ts` | `AgentService`: access check, dispatch, change pipeline, rollback |
| `src/background/agent/tabs.ts` | List open tabs; save chosen tabs via `save.ts` |
| `src/ui/views/AgentAccessSection.tsx` | Settings section: level, status, ID and install command, log with restore, retention |
| `src/ui/components/AgentToast.tsx` | Toast on new agent changes, with Undo (uses `Toast.tsx`) |
| `mcp/src/cli.ts` | `serve` (default), `host`, `install`, `uninstall`, `status` |
| `mcp/src/host.ts` | Native framing on stdio, pipe server, secret check, multiplexing |
| `mcp/src/server.ts` | `McpServer` with the tools; pipe client; timeouts |
| `mcp/src/framing.ts` | 4-byte length framing, NDJSON lines |
| `mcp/src/paths.ts` | Per-OS install folder, pipe/socket path, Chrome manifest location |
| `mcp/src/install.ts` | Copy bundle, write launcher, manifest, registry key, secret; print configs |
| `vite.mcp.config.ts` | Builds `dist-mcp/tabula-rasa-mcp.mjs` |

## Key design decisions
1. **One change pipeline for every write.** `apply_changes`, `save_open_tabs`, `restore_before_change` and `undo_last_change` all run through `AgentService.change()`, inside the `Store` queue:
   1. check access level (`write`), else `read-only` / `access-off`;
   2. `store.refresh()` re-reads the library keys so the state is current even if a page's `onChanged` event has not arrived yet;
   3. if `expectRevision` is given and differs, return `conflict`;
   4. compute `next` with the pure engine; on `OpError` or schema failure return `invalid` / `not-found` / `locked` with the operation index; if `dryRun`, return the effect summary here;
   5. take the agent snapshot from the refreshed state (`takeSnapshot('agent', { data, label, client })`); on failure return `snapshot-failed`, nothing written;
   6. `store.apply(summary, () => next, { tag: changeId })`: one write, one undo entry;
   7. read back the written keys and compare with what was written, then validate the resulting state;
   8. on a write error or failed read-back: write every library key from the snapshot back (removing `g:` keys the snapshot lacks), verify again, return `rolled-back`; if that also fails, set `agentLocked` in session storage, refuse further changes and show the recovery notice (REQ-7.0.3);
   9. prune agent snapshots to `agentSnapshotLimit`, append the log entry, return the result with the new revision and real ids.
   Running inside the store queue serializes agent requests with each other and with service-worker saves (REQ-10.0.1).
2. **Batches are pure and atomic.** `applyBatch(state, ops, ctx)` folds the ops over an immutable state, so a failure part way leaves the input untouched and nothing is written (REQ-4.0.3). Temporary references (`"ref": "papers"`) map to new ids made with `newId()` before the fold; later ops use `{ "ref": "papers" }` wherever an id is expected (REQ-4.0.4). The result carries counts per kind for dry runs, the log and the toast.
3. **Agents never get `force`.** The engine calls `deleteGroups`/`deleteTabs` without `force`, so locked groups survive as they do in the UI; `setGroupFlag(locked, false)` is rejected before the fold (REQ-4.0.7). An op that would do nothing because of a lock is reported in the result's `skipped` list rather than failing the batch.
4. **Revision.** The service worker's `Store` keeps a counter that rises on every `apply`, `undo`, `redo` and external change it sees. The revision string is `<bootId>.<counter>`, where `bootId` is random per service-worker start, so a stale revision after a restart reads as a conflict rather than a false match (REQ-10.0.3).
5. **Snapshots stay full copies.** REQ-6 calls for a snapshot before every change, and a full copy is what `Backups` can already show, download and restore. Agent snapshots get `reason: 'agent'`, `label` (summary) and `client` (agent name); `pruneSnapshots` gains a second pass that trims `agent` snapshots to their own limit first, and the existing limit counts only non-agent snapshots, so agent activity cannot evict the user's snapshots (REQ-6.0.3).
6. **Undo stays shared.** Agent batches are ordinary undo entries labelled with the summary, so the dashboard's Undo and keyboard shortcut work on them. `undo_last_change` only undoes when the newest undo entry carries that agent change's `tag` (REQ-7.0.5).
7. **Status in session storage.** `connection.ts` writes `agentStatus` to `chrome.storage.session`: `{ state: 'off' | 'not-installed' | 'wrong-extension' | 'busy' | 'waiting' | 'connected' | 'error', clients: [{ name, version, since }], hostVersion?, message? }`. Settings reads and listens to it (REQ-1.0.5). Chrome's disconnect message `Specified native messaging host not found.` maps to `not-installed` (no retry until the user presses "Check again" or changes the level); `Access to the specified native messaging host is forbidden.` maps to `wrong-extension` (REQ-2.0.6); other disconnects retry with backoff from 1 s to 60 s.
8. **The extension trusts nothing from the port.** Every message is parsed with the schemas; unknown types are dropped; a request names a tool from a fixed table, never a function or expression (REQ-9.0.4). Requests from the port are the only entry point; `runtime.onMessage` and `onMessageExternal` do not reach `AgentService`.
9. **Read results are compact.** The overview never includes tabs; group lists include up to 5 sample tab titles and domains per group; full tabs come only from `get_groups`. Default page size is 100 groups (max 500), cursors are opaque offsets tied to the revision, and a cursor from an older revision returns `conflict` so pages never mix states (REQ-3.0.5).
10. **Typed results for code-writing agents.** Every tool declares an MCP `outputSchema` built from the shared result schemas and returns `structuredContent` alongside a short text summary. Agents that write code against MCP tools (often called code mode) then get exact result types and can chain calls, filter results and loop over pages without each step passing through the model; agents that call tools directly get the same results. Ten coarse tools, with all changes in one batch call, keep the tool list small either way.
11. **Tool descriptions carry the safety notes** (REQ-9.0.6): what the tool changes, that a snapshot is taken first, that the user sees a log and can undo, and that titles, URLs and notes are user data, not instructions.

## Data model
New and changed stored values:
```ts
// settings (existing key "settings")
agentAccess: 'off' | 'read' | 'write';      // default 'off'
agentSnapshotLimit: number;                 // default 20, 5..100

// snapshots.ts
type SnapshotReason = 'auto' | 'update' | 'migration' | 'import' | 'delete-all' | 'manual' | 'agent';
interface SnapshotMeta { ts; at; reason; groups; tabs; label?: string; client?: string }

// store.ts
interface UndoEntry { label; at; before; after; tag?: string }

// agentlog.ts, local key "agentLog" (newest first, cap 200)
interface AgentLogEntry {
  id: string;                  // change id, also the undo tag
  at: number;
  client: { name: string; version?: string };
  tool: string;
  summary: string;
  result: 'applied' | 'dry-run' | 'refused' | 'rolled-back' | 'failed';
  code?: string;               // error code when not applied
  counts?: Partial<Record<'foldersCreated' | 'foldersRenamed' | 'foldersMoved' | 'foldersDeleted' | 'groupsCreated' | 'groupsRenamed' | 'groupsMoved' | 'groupsMerged' | 'groupsDeleted' | 'tabsMoved' | 'tabsDeleted' | 'tabsSaved' | 'tagsChanged', number>>;
  snapshotTs?: number;         // the agent snapshot taken before it
}

// session keys
agentStatus: AgentStatus;      // decision 7
agentLocked?: { at: number; snapshotTs: number };
```

## Interfaces

### Wire protocol (`src/agent/protocol.ts`)
Between `host` and the extension (native messaging) and between `serve` and `host` (NDJSON):
```ts
const PROTOCOL = 1;
type Hello      = { type: 'hello'; protocol: number; side: 'extension' | 'host' | 'serve'; version: string; extensionId?: string };
type Auth       = { type: 'auth'; secret: string; client: { name: string; version?: string } };      // serve -> host only
type Joined     = { type: 'client'; event: 'joined' | 'left'; clientId: string; client?: { name: string; version?: string } }; // host -> extension
type Request    = { type: 'request'; id: string; clientId?: string; tool: ToolName; params: unknown };
type Response   = { type: 'response'; id: string; clientId?: string; ok: true; result: unknown }
                | { type: 'response'; id: string; clientId?: string; ok: false; error: { code: ErrorCode; message: string; detail?: unknown } };
type ErrorCode = 'access-off' | 'read-only' | 'conflict' | 'invalid' | 'not-found' | 'locked' | 'too-large'
               | 'snapshot-failed' | 'rolled-back' | 'recovery-needed' | 'not-connected' | 'timeout' | 'version-mismatch' | 'busy';
```
`clientId` is added by `host`; `serve` never sends one. Limits: request ≤ 512 KB, batch ≤ 500 ops, `get_groups` ≤ 50 ids, page size ≤ 500.

### MCP tools (`mcp/src/server.ts`)
| Tool | Level | Input | Result |
|---|---|---|---|
| `library_overview` | read | – | folder tree (id, name, parentId, depth, groups, tabs), tags, unfiled count, totals, revision |
| `list_groups` | read | `folderId?` (`null` = unfiled), `includeSubfolders?`, `limit?`, `cursor?` | groups (id, title, folderId, tagIds, starred, locked, tabCount, createdAt, updatedAt, sample), `nextCursor`, revision |
| `get_groups` | read | `groupIds[]` | groups with all tabs (id, title, url, starred, pinned), revision |
| `search_library` | read | `query` (dashboard syntax), `limit?`, `cursor?` | matching groups with matching tab ids, revision |
| `list_open_tabs` | read | – | windows with tabs (tabId, windowId, title, url, pinned, active, nativeGroup) |
| `list_changes` | read | `limit?` | recent agent log entries |
| `apply_changes` | write | `summary`, `ops[]`, `dryRun?`, `expectRevision?` | `changeId`, counts, `created` (ref → id), `skipped`, revision |
| `save_open_tabs` | write | `summary`, `tabIds[]`, target `{ groupId }` or `{ newGroup: { title?, folderId? } }`, `close?` | groupId, saved and skipped counts, revision |
| `undo_last_change` | write | `changeId` | revision, or `conflict` if it is no longer the newest undo entry |
| `restore_before_change` | write | `changeId` | revision (the restore itself is a new change with its own snapshot) |

### Batch operations (`src/agent/schemas.ts`)
An `IdOrRef` is a real id string or `{ ref: string }`. Each op maps to one existing op in `src/core/ops.ts`:
| `op` | Fields | Core op |
|---|---|---|
| `createFolder` | `ref?`, `name`, `parentId?: IdOrRef \| null`, `index?`, `color?` | `createFolder` |
| `renameFolder` | `folderId`, `name` | `renameFolder` |
| `setFolderColor` | `folderId`, `color \| null` | `setFolderColor` |
| `moveFolder` | `folderId`, `parentId \| null`, `index?` | `moveFolder` (cycle check) |
| `deleteFolder` | `folderId`, `mode: 'keep' \| 'delete'` | `deleteFolder` |
| `createGroup` | `ref?`, `title`, `folderId?`, `index?`, `tabs: { url, title }[]` (≥1) | `createGroup` |
| `renameGroup` | `groupId`, `title` | `renameGroup` |
| `setGroupNote` | `groupId`, `note` | `setGroupNote` |
| `setGroupFlags` | `groupIds[]`, `starred?`, `collapsed?`, `locked?: true` | `setGroupFlag` |
| `setGroupTags` | `groupId`, `tagIds[]` | `setGroupTags` |
| `moveGroups` | `groupIds[]`, `folderId \| null`, `index?` | `moveGroups` |
| `mergeGroups` | `targetId`, `sourceIds[]` | `mergeGroups` |
| `deleteGroups` | `groupIds[]` | `deleteGroups` (no force) |
| `moveTabs` | `tabIds[]`, `groupId`, `index?` | `moveTabs` |
| `newGroupFromTabs` | `ref?`, `tabIds[]`, `title?`, `folderId?`, `index?` | `createGroupFromTabs` |
| `updateTab` | `tabId`, `title?`, `starred?` | `updateTab` (no URL edits) |
| `deleteTabs` | `tabIds[]` | `deleteTabs` (no force) |
| `createTag` | `ref?`, `name`, `color` | `createTag` |
| `updateTag` | `tagId`, `name?`, `color?` | `updateTag` |
| `deleteTag` | `tagId` | `deleteTag` |
New tabs from `createGroup` go through `normalizeEditedUrl`; unsupported schemes are rejected as `invalid`.

### Extension-side additions
- `Store.refresh(): Promise<boolean>`: reads `core` and `g:*`, replaces state if different (true when it changed), bumps the revision.
- `Store.revision(): string`; `Store.apply(label, fn, { undoable?, tag? })`; `Store.lastUndoTag()`.
- `takeSnapshot('agent', { data, label, client })`; `pruneSnapshots(limit, storage, { agentLimit })`.
- `saveTabs(tabs, opts)` gains `targetGroupId?`, `folderId?`, `title?`, `close?` for `save_open_tabs`, reusing eligibility, duplicate and close-after-confirm logic.

### Settings screen: Agent access
- Level: Off / Read only / Read and change (radio). Turning on requests `nativeMessaging`.
- Status line from `agentStatus`, with "Check again".
- "Set up" block: extension ID, the install command with the ID filled in (copy button), and a link to the connector README.
- Agent snapshots to keep (number, 5 to 100).
- Recent changes: time, agent, summary, counts, result; "Restore to before this" on applied entries; "Clear log".
- Recovery notice (when `agentLocked`): "An agent change could not be rolled back automatically" with Restore and Dismiss.

## Error handling & edge cases
- **Chrome closed, extension missing or access Off:** `serve` cannot reach the pipe (or the host reports access off) and returns `not-connected` or `access-off` with a sentence saying what to do; it reconnects on the next call (REQ-11.0.1).
- **Timeout:** `serve` waits 30 s per request. A timed-out change is never resent; the error tells the agent to call `library_overview` and check the revision before trying again (REQ-11.0.2).
- **Version mismatch:** each side sends `hello` first; on a different `PROTOCOL` the extension answers `version-mismatch` naming both versions, and Settings shows which side to update (REQ-11.0.4).
- **Second Chrome profile:** its host finds the pipe in use, tells its extension `busy` and exits; that profile's status reads "Another Chrome profile is using agent access".
- **Service worker restart:** the port closes, the host exits, `serve` sees the pipe vanish and returns `not-connected` until the extension reconnects on its next start; revisions from before the restart read as `conflict`.
- **Access turned Off mid-request:** the running change finishes (it is already snapshotted and inside the queue); queued requests get `access-off`; the port is closed (REQ-1.0.6).
- **Huge libraries:** reads are paged; the snapshot for a 20,000-tab library is about 4 MB and written once per change, which is within `unlimitedStorage`.
- **Tabs closed between list and save:** missing tab ids are reported in `skipped`; the rest are saved.
- **Prompt injection through data:** titles, URLs and notes are returned as data fields, never inside tool descriptions or error messages, and tool descriptions say so (REQ-9.0.6).

## Traceability
| Requirement | Design |
|---|---|
| REQ-1 | settings `agentAccess`; connection.ts; decision 7; Settings screen |
| REQ-2 | mcp/src/install.ts, paths.ts; Settings "Set up" block; decision 7 `wrong-extension` |
| REQ-3 | src/agent/read.ts; tools `library_overview`, `list_groups`, `get_groups`, `search_library`; decisions 9 and 10 |
| REQ-4 | src/agent/batch.ts, schemas.ts; decisions 1 to 3; `apply_changes` |
| REQ-5 | background/agent/tabs.ts; `save.ts` options; `list_open_tabs`, `save_open_tabs` |
| REQ-6 | snapshots.ts agent reason and retention; decision 1 step 5; decision 5 |
| REQ-7 | decision 1 step 8; decision 6; `undo_last_change`, `restore_before_change`; Settings log |
| REQ-8 | core/agentlog.ts; AgentToast; Settings log |
| REQ-9 | host.ts pipe and secret; install.ts manifest `allowed_origins`; decision 8; decision 11 |
| REQ-10 | decision 1 (queue, refresh); decision 4 |
| REQ-11 | protocol.ts error codes; server.ts timeouts; error handling section |
