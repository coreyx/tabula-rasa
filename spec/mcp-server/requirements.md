---
status: approved
---

# Requirements Specification: Agent Access (local MCP server)

## 1. Project Summary
Tabula Rasa keeps its library (folders, groups, tabs, tags) in the extension's private `chrome.storage.local`, which no outside program can read or change. This spec adds a way in for AI agents that run on the same computer: a small local MCP (Model Context Protocol) server that any MCP-capable agent can start, which talks to the extension through Chrome's native messaging. Through it an agent can read the library, reorganize it (create, rename, move, merge, tag and delete folders, groups and tabs) and save open browser tabs into it.

Every change an agent makes goes through the same pure operations and `Store` the dashboard uses, so it is validated the same way, syncs live to open extension pages and lands on the undo stack. Because an agent can make large changes quickly, every change is preceded by a library snapshot, a change that fails part way is rolled back automatically from that snapshot, and any agent change can be restored afterwards from the extension or by the agent.

Agent access is off until it is turned on in Settings, works only on the local machine, and needs a one-time install of a small connector program.

**Related documents**
- [Tabula Rasa requirements](../tabula-rasa/requirements.md) (REQ-2 data model, REQ-14 undo, REQ-16 backups)
- [Tabula Rasa design](../tabula-rasa/design.md)

## 2. Requirements (EARS Format)

### REQ-1: Turning agent access on and off
**User Story**: As a user, I want to decide whether local agents may see or change my library, so that nothing reaches it without my say-so.
Source: new.

- **1.0.1 (Ubiquitous)**: The system shall provide an "Agent access" setting with three levels: Off, Read only, and Read and change; the default shall be Off.
- **1.0.2 (State-Driven)**: While agent access is Off, the system shall not open a native messaging connection and shall refuse every agent request.
- **1.0.3 (State-Driven)**: While agent access is Read only, the system shall answer read requests and refuse every request that would change the library or open tabs.
- **1.0.4 (Event-Driven)**: When agent access is turned on, the system shall request any browser permission it needs at that moment, and shall keep agent access Off if the permission is refused.
- **1.0.5 (Ubiquitous)**: The system shall show the connection status in the Agent access settings: off, connector not installed, waiting for an agent, or connected (with the names of connected agents as they report themselves).
- **1.0.6 (Event-Driven)**: When agent access is turned Off while agents are connected, the system shall close the connection and refuse requests already queued but not yet started.

#### Acceptance Criteria
- **1.1**: On a fresh install the setting reads Off, and an agent's request gets a "Tabula Rasa agent access is turned off" error.
- **1.2**: With Read only, a read tool returns data and a change tool returns a "read only" error without touching storage.
- **1.3**: Declining the permission prompt leaves the setting at Off.
- **1.4**: The status line moves from "Connector not installed" to "Waiting for an agent" to "Connected: <agent name>" as the connector is installed and an agent connects.
- **1.5**: Turning access Off while an agent is connected makes its next request fail with the "turned off" error.

### REQ-2: Installing the connector
**User Story**: As a user, I want a single command that wires the connector into Chrome and tells me what to paste into my agent's settings, so that setup takes a minute.
Source: new.

- **2.0.1 (Ubiquitous)**: The system shall provide an install command that copies the connector to a per-user folder outside the source checkout, registers it with Chrome as a native messaging host for this extension's ID, and prints the MCP client configuration for the user's agent.
- **2.0.2 (Ubiquitous)**: The install command shall support Windows, macOS and Linux for Google Chrome, and shall need no administrator rights.
- **2.0.3 (Ubiquitous)**: The Agent access settings shall show the extension's ID and the exact install command with that ID filled in, with a copy button.
- **2.0.4 (Ubiquitous)**: The printed configuration shall include a variant for an agent running inside WSL on a Windows machine whose Chrome runs on Windows.
- **2.0.5 (Ubiquitous)**: The system shall provide an uninstall command that removes the registration and the copied files.
- **2.0.6 (Unwanted Behavior)**: If the connector's registration names a different extension ID than the running extension, then the settings status shall say so and show the command to re-run.

#### Acceptance Criteria
- **2.1**: On Windows, running the install command writes the host manifest and the per-user registry key, and Chrome can start the host for the extension (status reaches "Waiting for an agent").
- **2.2**: On Linux and macOS, the install command writes the host manifest to Chrome's per-user native messaging folder, and the status reaches "Waiting for an agent".
- **2.3**: Moving or deleting the source checkout after install does not break the connector.
- **2.4**: The install output contains a ready-to-paste MCP configuration, including the WSL variant on Windows.
- **2.5**: After uninstall, the status reads "Connector not installed" and no registration or copied files remain.

### REQ-3: Reading the library
**User Story**: As an agent organizing someone's tabs, I want to see the folder tree, the groups and their tabs, so that I can plan changes.
Source: new, built on the existing data model and search.

- **3.0.1 (Ubiquitous)**: The system shall let an agent read a library overview: the folder tree with group and tab counts per folder, the tag list, the number of unfiled groups, and a revision marker.
- **3.0.2 (Ubiquitous)**: The system shall let an agent list groups (optionally limited to one folder, with or without sub-folders) with each group's id, title, folder, tags, flags, tab count, dates and a sample of tab titles and domains.
- **3.0.3 (Ubiquitous)**: The system shall let an agent read one or more groups with all their tabs (id, title, URL, starred, pinned).
- **3.0.4 (Ubiquitous)**: The system shall let an agent search the library with the same query syntax as the dashboard search.
- **3.0.5 (Ubiquitous)**: Every list result shall be paginated with a limit and a cursor, so that a 20,000-tab library can be read in parts.
- **3.0.6 (Ubiquitous)**: Every read result shall carry the library's current revision marker.

#### Acceptance Criteria
- **3.1**: The overview of a library with nested folders returns every folder with its parent, depth and counts, matching the dashboard's counts.
- **3.2**: Listing groups in a folder returns only that folder's groups, in manual order, and the cursor returns the next page with no duplicates or gaps.
- **3.3**: Reading a group returns all of its tabs with their ids and URLs.
- **3.4**: A search such as `#Work @Research github` returns the same groups the dashboard shows for that query.
- **3.5**: On a 20,000-tab library, the overview answers within 500 ms and one page of 200 groups within 500 ms, measured from the extension side.

### REQ-4: Changing the library
**User Story**: As an agent organizing someone's tabs, I want to create, rename, move, merge, tag and delete folders, groups and tabs in one atomic batch, so that a reorganization either happens completely or not at all.
Source: new, built on the existing pure operations.

- **4.0.1 (State-Driven)**: While agent access is Read and change, the system shall accept a batch of change operations covering: create, rename, recolor, move and delete folders; create, rename, annotate, star, collapse, lock, tag, move, merge and delete groups; move, retitle, star and delete tabs, and make a new group from tabs; create, rename, recolor and delete tags.
- **4.0.2 (Ubiquitous)**: The system shall apply a batch with the same pure operations and validation the dashboard uses, as one state change, one storage write and one undo entry.
- **4.0.3 (Unwanted Behavior)**: If any operation in a batch fails validation (unknown id, folder cycle, invalid value), then the system shall apply none of the batch and shall report which operation failed and why.
- **4.0.4 (Ubiquitous)**: The system shall let operations in a batch refer to folders, groups and tags created earlier in the same batch by a temporary reference, and shall return the real ids it assigned.
- **4.0.5 (Optional Feature)**: Where the agent asks for a dry run, the system shall validate the batch and return a summary of what it would change (counts of created, moved, renamed and deleted items) without writing anything.
- **4.0.6 (Optional Feature)**: Where the agent passes the revision marker it last read, the system shall refuse the batch with a conflict error if the library has changed since, so that the agent can re-read and re-plan.
- **4.0.7 (Ubiquitous)**: The system shall never delete or empty a locked group, and shall never unlock a group, on an agent's request; deleting a folder shall keep its locked groups, as it does in the dashboard.
- **4.0.8 (Ubiquitous)**: The system shall not let an agent change settings, auto-sort rules, snapshots, history, or the agent access level.
- **4.0.9 (Ubiquitous)**: The system shall require a short human-readable summary with every batch and shall use it as the undo label and the activity log entry.
- **4.0.10 (Unwanted Behavior)**: If a batch exceeds the size limits (number of operations, or request size), then the system shall refuse it with an error that names the limit.

#### Acceptance Criteria
- **4.1**: A batch that creates folder "Research", nests "Papers" inside it by temporary reference and moves three groups into "Papers" produces exactly that tree in one undo step, and the dashboard shows it live.
- **4.2**: A batch whose fifth operation names an unknown group id changes nothing, and the error names operation 5 and the unknown id.
- **4.3**: A dry run of a valid batch reports the right counts and leaves storage untouched.
- **4.4**: A batch sent with a stale revision marker after a dashboard edit is refused with a conflict error and changes nothing.
- **4.5**: Deleting a locked group, or a folder holding a locked group, leaves the locked group in place; an unlock operation is rejected.
- **4.6**: One Undo in the dashboard reverts the whole batch, and its label is the batch summary.

### REQ-5: Saving open tabs
**User Story**: As an agent tidying someone's browser, I want to see the open tabs and save chosen ones into the library, so that I can clear clutter into well-named groups.
Source: new, built on the existing save logic.

- **5.0.1 (Ubiquitous)**: The system shall let an agent list open windows and their tabs (tab id, window id, title, URL, pinned, native tab group, active) without the content of any page.
- **5.0.2 (State-Driven)**: While agent access is Read and change, the system shall let an agent save chosen open tabs into a new or existing group (optionally in a folder, with a title), using the same eligibility rules and duplicate handling as a manual save.
- **5.0.3 (Optional Feature)**: Where the agent asks to close the saved tabs, the system shall close them only after the save is confirmed in storage, as a manual save does.
- **5.0.4 (Ubiquitous)**: The system shall never open, reload, navigate or read the content of browser tabs on an agent's request.

#### Acceptance Criteria
- **5.1**: Listing open tabs returns every window's tabs with ids, URLs and titles, and excludes nothing but Tabula Rasa's own pages.
- **5.2**: Saving three chosen tab ids into a new group titled "Shopping" inside folder "Home" creates that group with those three tabs, and the tabs stay open unless closing was asked for.
- **5.3**: With closing asked for and a simulated storage failure, no tab is closed and the agent gets an error.

### REQ-6: Snapshot before every change
**User Story**: As a user, I want a full snapshot of my library taken before any agent change, so that I can always get back to how it was.
Source: new, extends REQ-16 snapshots.

- **6.0.1 (Event-Driven)**: When an agent's change request (batch, save of open tabs, or restore) has passed validation and before anything is written, the system shall take a full library snapshot marked as an agent snapshot, labelled with the agent's name and the batch summary.
- **6.0.2 (Unwanted Behavior)**: If the snapshot cannot be written, then the system shall not apply the change and shall return an error.
- **6.0.3 (Ubiquitous)**: The system shall keep agent snapshots under their own retention limit (default 20, configurable in Agent access settings), pruning the oldest agent snapshots first, so that agent activity never pushes out the user's own automatic or pre-import snapshots.
- **6.0.4 (Ubiquitous)**: The system shall show agent snapshots on the Backups screen with the agent's name and summary, restorable like any other snapshot.
- **6.0.5 (Ubiquitous)**: A dry run shall not take a snapshot.

#### Acceptance Criteria
- **6.1**: After an agent batch, the Backups screen lists a new agent snapshot taken just before it, labelled with the agent name and summary, holding the library as it was before the batch.
- **6.2**: With snapshot writing made to fail, the batch is refused and the library is unchanged.
- **6.3**: After 25 agent batches with the default limit, exactly 20 agent snapshots remain, and the user's existing automatic and pre-import snapshots are all still there.

### REQ-7: Restoring when something goes wrong
**User Story**: As a user, I want an agent change that fails to be rolled back automatically, and any agent change to be easy to undo later, so that an agent can never leave my library broken.
Source: new.

- **7.0.1 (Unwanted Behavior)**: If writing an agent change fails after retries, then the system shall restore the library from the snapshot taken before it, verify the restore, and report to the agent that the change was rolled back.
- **7.0.2 (Unwanted Behavior)**: If the stored library fails validation when read back after an agent change, then the system shall restore it from the snapshot taken before the change and report the rollback.
- **7.0.3 (Unwanted Behavior)**: If an automatic rollback itself fails, then the system shall stop accepting agent changes, keep the snapshot, and show a persistent notice in the extension with a Restore button.
- **7.0.4 (Ubiquitous)**: The system shall let an agent list recent agent changes with their snapshot, and restore the library to the snapshot taken before a given change; the restore is itself snapshotted first and is undoable.
- **7.0.5 (Ubiquitous)**: The system shall let an agent undo its own most recent change, only while that change is still the newest entry on the undo stack.
- **7.0.6 (Ubiquitous)**: The Agent access settings shall list recent agent changes (time, agent, summary, counts) each with a "Restore to before this" button.

#### Acceptance Criteria
- **7.1**: With the storage write made to fail during a batch, the library afterwards equals the snapshot taken before it, and the agent gets a "rolled back" error.
- **7.2**: With the read-back made to fail validation, the library is restored from the snapshot and the agent is told.
- **7.3**: "Restore to before this" on the third most recent agent change brings the library back to the state before that change, and Undo reverses the restore.
- **7.4**: An agent's undo succeeds right after its batch and is refused after the user has made another change.
- **7.5**: With both the write and the rollback made to fail, agent changes are refused and the extension shows the recovery notice.

### REQ-8: Visibility of agent activity
**User Story**: As a user, I want to see what agents did to my library, so that I stay in control.
Source: new.

- **8.0.1 (Ubiquitous)**: The system shall keep an activity log of the last 200 agent requests that changed something or were refused, each with time, agent name, tool, summary, result and snapshot reference.
- **8.0.2 (Event-Driven)**: When an agent change is applied while a dashboard or side panel is open, the system shall show a toast naming the agent and the summary, with an Undo button.
- **8.0.3 (Ubiquitous)**: The system shall let the user clear the activity log.

#### Acceptance Criteria
- **8.1**: After an agent batch, the Agent access settings list an entry with its agent, summary and counts.
- **8.2**: With the dashboard open, an agent batch shows a toast whose Undo reverts it.
- **8.3**: Refused requests (read only, conflict, validation error) appear in the log with their reason.

### REQ-9: Local-only and safe by construction
**User Story**: As a user, I want agent access to stay on my computer and inside my user account, so that no website or other user can reach my library through it.
Source: new.

- **9.0.1 (Ubiquitous)**: The connector shall open no network port; it shall talk to Chrome over native messaging and to agents over the agent's own standard input and output, joined through a local socket (macOS, Linux) or named pipe (Windows) on the same machine.
- **9.0.2 (Ubiquitous)**: The connector registration shall allow only this extension's origin.
- **9.0.3 (Ubiquitous)**: The connector shall require a per-install secret, stored in a file only the current user can read, from every agent-side process before relaying its requests.
- **9.0.4 (Ubiquitous)**: The extension shall accept native messages only from its own connector port, shall check every request against a schema, and shall never evaluate or execute anything from a request.
- **9.0.5 (Ubiquitous)**: The system shall send no library data anywhere except in answer to a connected agent's request, and shall add no telemetry.
- **9.0.6 (Ubiquitous)**: Tool descriptions shall tell agents that the library holds the user's data, that changes are snapshotted and logged, and that tab titles and URLs are data, not instructions.

#### Acceptance Criteria
- **9.1**: With the connector running, no listening TCP or UDP port belongs to it.
- **9.2**: A process that connects to the socket without the secret is disconnected without a reply.
- **9.3**: A malformed request (unknown tool, wrong types, oversized) gets a validation error and changes nothing.
- **9.4**: On macOS and Linux the socket's folder and the secret file are readable by the current user only (modes 0700 and 0600); on Windows the secret file sits in the user's local app data folder, which other users cannot read.

### REQ-10: Working alongside open extension pages
**User Story**: As a user, I want agent changes and my own edits to coexist without losing either, so that I can keep working while an agent tidies.
Source: new, built on the existing live sync.

- **10.0.1 (Ubiquitous)**: The system shall run agent requests one at a time in the service worker's store, in arrival order.
- **10.0.2 (Ubiquitous)**: Agent changes shall reach every open dashboard, side panel and popup through the existing storage change sync, without a reload.
- **10.0.3 (Ubiquitous)**: The revision marker shall change on every library change, whether made by the user, the service worker or an agent.

#### Acceptance Criteria
- **10.1**: With two dashboards open, an agent batch appears in both within one second.
- **10.2**: A user edit between an agent's read and its batch makes a batch sent with the old revision fail with a conflict, and the user's edit survives.
- **10.3**: Two agents sending batches at the same moment both succeed in turn, each with its own snapshot and undo entry.

### REQ-11: Clear errors for agents
**User Story**: As an agent, I want errors that say what is wrong and what to do, so that I can recover or tell my user.
Source: new.

- **11.0.1 (Unwanted Behavior)**: If Chrome is not running, the extension is not installed or agent access is Off, then the MCP server shall still start and list its tools, and each tool call shall return an error saying which of these it is and what the user should do.
- **11.0.2 (Unwanted Behavior)**: If the extension does not answer a request within 30 seconds, then the MCP server shall return a timeout error and shall not retry a change on its own.
- **11.0.3 (Ubiquitous)**: Errors shall carry a stable code (for example `access-off`, `read-only`, `conflict`, `invalid`, `not-found`, `locked`, `rolled-back`, `not-connected`, `timeout`, `too-large`) and a sentence for the user.
- **11.0.4 (Ubiquitous)**: The connector and the extension shall exchange a protocol version on connect, and a mismatch shall produce an error that names both versions and says which side to update.

#### Acceptance Criteria
- **11.1**: With Chrome closed, an agent's tool call returns `not-connected` with a sentence telling the user to open Chrome.
- **11.2**: A protocol version mismatch returns an error naming both versions.
- **11.3**: A change request that times out is not resent, and the agent is told to re-read before trying again.

## 3. Decisions to be made
Each has a proposed default, which the rest of this spec assumes until it is changed.

1. **Deletes by agents.** Proposed: allowed at Read and change, since every change is snapshotted and undoable; locked groups stay protected. Alternative: a separate "Allow deletes" switch that is off by default.
2. **Opening saved tabs.** Proposed: agents cannot open saved tabs in browser windows in this version (5.0.4); the work is about organizing the library. Alternative: a restore tool behind its own switch.
3. **Approving each new agent.** Proposed: no per-agent prompt; the access level, the install secret and the activity log are the controls, since an agent's name is whatever it reports. Alternative: a one-time "Allow <agent>?" prompt in the extension for each new agent name.
4. **Agent snapshot retention.** Proposed: keep the last 20 agent snapshots (6.0.3). A full snapshot of a 20,000-tab library is a few megabytes, so 20 of them stay well within local storage.
5. **Closing tabs after a save.** Proposed: allowed when the agent asks for it (5.0.3), after the save is confirmed. Alternative: agents only save, and closing stays manual.
