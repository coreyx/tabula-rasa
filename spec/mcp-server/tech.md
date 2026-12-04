---
status: approved
---

# Agent Access Tech Stack

## Summary
A TypeScript connector for Node.js 22+, built from this repo into one bundled file, that runs in two roles: a Chrome native messaging host that Chrome starts for the extension, and an MCP server over stdio that each agent starts. The two roles meet over a local named pipe (Windows) or Unix socket (macOS, Linux). The MCP side uses the official `@modelcontextprotocol/sdk` with `zod` schemas that are shared with the extension, which checks every request again before running it through the existing `Store` and pure operations.

## Decisions

### Way into the extension
**Choice:** Chrome native messaging (`chrome.runtime.connectNative`) from the service worker to a registered host.
**Why:** The library lives in `chrome.storage.local`, which only the extension can reach (REQ-3, REQ-4). Native messaging is Chrome's supported channel between an extension and a local program: Chrome starts the host itself, only the extension origins listed in the host's registration can reach it (REQ-9.0.2), and no network port is involved (REQ-9.0.1). Since Chrome 105 an open native messaging port keeps the MV3 service worker alive, so the extension can hold the connection while agent access is on.
**Alternatives considered:**
- *A local WebSocket or HTTP server that the service worker connects to.* Works, but the server listens on a port that every local process and, through DNS rebinding, web pages can try to reach, so it needs its own origin checks and tokens. Native messaging gets these properties from Chrome.
- *Browser automation (driving the dashboard through DevTools or a browser extension).* Slow, breaks whenever the UI changes, and bypasses the validation the ops layer gives.
- *Export and re-import of the JSON backup.* Needs the user to trigger both ends every time, and an import replaces data instead of making targeted, undoable changes.

### How agents reach the connector
**Choice:** MCP over stdio. The agent starts `tabula-rasa-mcp serve`; that process connects to the native host's local pipe or socket and relays tool calls.
**Why:** Chrome, not the agent, starts the native host, so the agent's process and Chrome's process have to meet somewhere. A per-user named pipe or Unix socket keeps that meeting local without a network port (REQ-9.0.1). stdio is the MCP transport every local agent supports, needs no auth headers, and works from WSL: an agent inside WSL starts the Windows build of the connector through WSL interop (`node.exe`), and stdio crosses the boundary, so the pipe is only ever used on the machine Chrome runs on (REQ-2.0.4).
**Alternatives considered:**
- *Streamable HTTP MCP served on `127.0.0.1` by the native host itself.* One process instead of two and no per-agent launch, but it opens a port (needs Origin checks and a bearer token), and in WSL's default NAT networking a WSL process cannot reach Windows' `127.0.0.1`. Kept as a possible later addition.
- *The agent's process as the native host.* Impossible: Chrome starts hosts itself, one per `connectNative` call.

### Runtime and language
**Choice:** TypeScript (same `typescript@6` and strict settings as the extension) on Node.js 22 or later.
**Why:** The batch operations, error codes and schemas are shared between the connector and the extension (REQ-4, REQ-9.0.4, REQ-11.0.3); one language means one definition. Node runs on all three operating systems the installer supports (REQ-2.0.2), and nothing here is performance-sensitive: the connector only relays small JSON messages. The repo's browser tests already run on Node 22 on Windows.
**Alternatives considered:**
- *Rust, as one static binary.* No Node needed on the machine and a smaller footprint, but the schemas and error codes would be written twice, and the work is message relaying, not computation.
- *Go.* Same trade-off as Rust.

### MCP library
**Choice:** `@modelcontextprotocol/sdk` 1.32.x (the official TypeScript SDK, MIT) with `zod` 4.x (MIT) for tool input schemas.
**Why:** It is the reference implementation, kept current with the protocol, and it handles initialization, tool listing, schema output and the stdio transport. Its tool definitions take zod schemas, which are the same schemas the extension uses to check requests (REQ-9.0.4).
**Health:** Both are actively maintained and widely used (SDK 1.32.2 published October 2026). A major SDK version change is contained in `mcp/src/server.ts`.

### Validation in the extension
**Choice:** The same `zod` schemas, imported into the service worker bundle.
**Why:** The extension is the trust boundary: it checks every request itself rather than trusting the connector (REQ-9.0.4). Sharing the schema file keeps the two sides from drifting. Adds roughly 60 KB to `background.js`; extension pages are not affected.
**Alternatives considered:** hand-written type guards like the ones in `model.ts`. Fine for stored data, but a batch has about 30 operation shapes, and error messages that name the failing field matter to agents (REQ-11).

### Build and packaging
**Choice:** A second Vite build (`vite.mcp.config.ts`, SSR/library mode, target `node22`) that bundles the connector and its dependencies into `dist-mcp/tabula-rasa-mcp.mjs`, plus small launchers: `tabula-rasa-mcp-host.cmd` on Windows, an executable shell script on macOS and Linux, each calling the Node binary by the absolute path found at install time.
**Why:** One self-contained file is easy to copy to a per-user folder, so the connector keeps working after the checkout moves (REQ-2.3), and needs no `npm install` on the target. Absolute Node paths matter because Chrome started from a desktop launcher does not see the PATH a version manager sets in a shell. Chrome on Windows runs non-`.exe` hosts through `cmd.exe`, so a `.cmd` launcher works there.
**Alternatives considered:** Node single executable applications (one `.exe` with Node built in, about 90 MB per OS, and a signing story on macOS); publishing to npm and installing with `npx` (no publish without a separate decision). Both stay open for later.

### Installer
**Choice:** A Node script in the same bundle: `tabula-rasa-mcp install --extension-id <id>` (also `npm run mcp:install -- --extension-id <id>` from a checkout) and `uninstall`. On Windows it writes the per-user registry key with `reg.exe` (no native module); on macOS and Linux it writes the host manifest into Chrome's per-user `NativeMessagingHosts` folder.
**Why:** Per-user locations need no administrator rights (REQ-2.0.2). `reg.exe` ships with Windows. Locations, from Chrome's native messaging documentation:
- Windows: `HKCU\Software\Google\Chrome\NativeMessagingHosts\tabula_rasa.mcp`, default value = path to the manifest.
- macOS: `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/tabula_rasa.mcp.json`.
- Linux: `~/.config/google-chrome/NativeMessagingHosts/tabula_rasa.mcp.json`.
Install folders: `%LOCALAPPDATA%\TabulaRasa\mcp`, `~/Library/Application Support/TabulaRasa/mcp`, `${XDG_DATA_HOME:-~/.local/share}/tabula-rasa/mcp`.

### Local pipe or socket
**Choice:** Node's `net` module: named pipe `\\.\pipe\tabula-rasa-mcp-<user hash>` on Windows; Unix socket `tabula-rasa-mcp.sock` in a 0700 folder (`$XDG_RUNTIME_DIR` when set, else the install folder) on macOS and Linux. Each agent-side process must first send the install secret (32 random bytes, hex, in a 0600 file in the install folder).
**Why:** No port (REQ-9.0.1). On macOS and Linux the folder mode already keeps other users out. On Windows, Node cannot set a pipe's access list, so the secret is what keeps other users out: they cannot read a file in another user's `%LOCALAPPDATA%` (REQ-9.0.3).

### Message framing
**Choice:** Native messaging's own framing (4-byte length in native byte order, then UTF-8 JSON) between Chrome and the host; newline-delimited JSON over the pipe or socket. stdout carries protocol data only; logs go to stderr and to a size-capped log file in the install folder.
**Why:** Fixed by Chrome. Messages from the host to Chrome are limited to 1 MB, so the connector refuses agent requests above 512 KB and a batch above 500 operations (REQ-4.0.10). Replies from Chrome to the host may be up to 64 MiB; pagination keeps them far smaller (REQ-3.0.5).

### Permission
**Choice:** Declare `nativeMessaging` under `optional_permissions` and request it when agent access is turned on (REQ-1.0.4). If Chrome rejects it as an optional permission, it moves to `permissions`, and the setting still starts Off.
**Why:** Most users never turn agent access on, so they should not see the "Communicate with cooperating native applications" install warning. Whether Chrome allows this permission as optional is to be confirmed in the first task.

### Testing
**Choice:** Vitest for the shared schemas, the batch engine, the agent service (against the existing fake `chrome` API, extended with a fake native port) and the connector's framing, relay and installer path logic. A Node integration test runs the real bundled connector in both roles with a scripted fake extension on the native side and the SDK's MCP client on the agent side. A Playwright test loads the unpacked extension in Chromium with a host manifest placed in the test profile's `NativeMessagingHosts` folder and drives a real tool call end to end (Linux CI; run locally on Windows).
**Why:** Matches the repo's existing split and the testing standard's pyramid. The batch engine and rollback path guard data integrity, so they carry the 90% coverage bar of `src/core` and `src/background`.

## Constraints & risks
- **Node on the Chrome machine.** The connector needs Node 22+ where Chrome runs (on Windows, even when the agent runs in WSL). A single-file executable can remove this later.
- **Extension ID.** An unpacked extension's ID depends on its folder path. The registration allows exactly one ID (no wildcards), so moving the unpacked folder means re-running install; the settings screen detects and explains it (REQ-2.0.6).
- **Service worker kept alive.** While agent access is on, the open native port keeps the service worker running. It is idle between requests, but it is no longer stopped after 30 seconds.
- **One Chrome profile at a time.** The pipe name is per OS user. A second profile with agent access on finds the pipe taken and reports it.
- **Native messaging in Chrome for Testing and Playwright's Chromium** reads hosts from different folders than Google Chrome; the end-to-end test places its manifest in the test profile, which is to be confirmed when that test is written.
- **SDK churn.** The MCP SDK moves quickly; it is pinned and wrapped in one file.
- **Licenses:** everything added is MIT.

## Decisions to be made
Each has a proposed default, which the design assumes.

1. **Stable extension ID.** Proposed: no manifest `key`; the settings screen shows the current ID and the install command with it filled in. Alternative: add a public `key` to `manifest.json` so the unpacked extension always has the same ID wherever its folder is (a later Chrome Web Store listing would still get its own ID, which the installer can also allow).
2. **Node or a single executable.** Proposed: Node 22+ with a bundled script. Alternative: per-OS single executables, no Node needed, larger files.
3. **HTTP transport for agents.** Proposed: stdio only in this version. Alternative: also serve Streamable HTTP on `127.0.0.1` with a bearer token for agents that cannot start a local command.
4. **Where the connector lives.** Proposed: an `mcp/` folder in this repo, sharing `src/agent/` with the extension, not published to npm. Alternative: a separate package or repository.
