# Tabula Rasa

![Tabula Rasa: the library in dark mode, with folders on the left and groups of saved tabs](docs/images/hero-dark.png)

An open-source tab manager for Chrome: save your open tabs into groups, organize them into nested folders by drag and drop, search, restore, and never lose them.

Version 1.0.0. See [RELEASE_NOTES.md](RELEASE_NOTES.md) for what it does and [CHANGELOG.md](CHANGELOG.md) for changes.
The specification is in [spec/tabula-rasa](spec/tabula-rasa).
Built with [SpecDevShip](https://specdevship.com).

## Install

[**Install Tabula Rasa from the Chrome Web Store**](https://chromewebstore.google.com/detail/tabula-rasa/jmbbngjmedpcalfmbampnblejoaeimpb). Chrome keeps it up to date.

To install a release build by hand instead:

1. Download `tabula-rasa-<version>.zip` and unzip it into a folder you'll keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).

## Build from source

Requires Node.js 22 or later.

```sh
npm ci
npm run build      # builds the extension into dist/
npm run zip        # packs dist/ into tabula-rasa-<version>.zip
```

Load `dist/` with **Load unpacked** as above. After rebuilding, click the reload icon on the extension's card.

## Agent access

Tabula Rasa can let AI agents on your computer, such as a coding assistant, read and organize your library. A small
connector in [`mcp/`](mcp) speaks the Model Context Protocol (MCP) to the agent and talks to the extension through
Chrome's native messaging. Agent access is off until you turn it on.

Nothing leaves your computer without your permission, and when it does through agent access, it goes only to your AI
agent. With a cloud-based agent, what the agent reads is sent to that agent's provider. Use a local AI model for
complete privacy.

For a step-by-step walk-through, including adding the connector to Claude Code and troubleshooting, see the
[agent access guide](docs/agent-access.md). The rest of this section is the reference.

### Set up the connector

You need Node.js 22 or later and a copy of this repository.

1. In Tabula Rasa, open **Settings** and find **Agent access**. It shows the extension ID and the install command
   for it.
2. In the repository folder, run the command it shows:

   ```sh
   npm ci
   npm run mcp:install -- --extension-id <extension ID>
   ```

   This builds the connector, copies it to a folder of your own (`~/.local/share/tabula-rasa/mcp` on Linux,
   `~/Library/Application Support/TabulaRasa/mcp` on macOS, `%LOCALAPPDATA%\TabulaRasa\mcp` on Windows), registers
   it with Chrome for this extension only, and prints the configuration to give your agent.
3. Back in **Agent access**, choose **Read only** or **Read and change**. The first time, Chrome may need to restart
   the extension to finish turning it on; if the status says so, click **Restart Tabula Rasa**. The status should
   read **Waiting for an agent**, and **Connected** once an agent starts the connector.

To remove it, run `npm run mcp:uninstall` and take the `tabula-rasa` entry out of your agent's configuration.

### Configure your agent

Agents start the connector as a local (stdio) MCP server. Most accept an `mcpServers` entry like the one the
installer prints; use the paths it printed for your computer:

```json
{
  "mcpServers": {
    "tabula-rasa": {
      "command": "/usr/bin/node",
      "args": ["/home/you/.local/share/tabula-rasa/mcp/tabula-rasa-mcp.mjs"]
    }
  }
}
```

On Windows the command is the path to `node.exe` and the argument is the bundle under `%LOCALAPPDATA%`.

For an agent running in WSL while Chrome runs on Windows, install the connector from Windows (in PowerShell or a
Windows terminal) and use the WSL configuration the installer prints. It starts the Windows Node through WSL, so the
connector runs next to Chrome:

```json
{
  "mcpServers": {
    "tabula-rasa": {
      "command": "/mnt/c/Program Files/nodejs/node.exe",
      "args": ["C:\\Users\\you\\AppData\\Local\\TabulaRasa\\mcp\\tabula-rasa-mcp.mjs"]
    }
  }
}
```

### Access levels

- **Off**: agents can't reach your library. This is the default.
- **Read only**: agents can read your groups, folders and tags, search them and list your open tabs, and change
  nothing.
- **Read and change**: agents can also save open tabs and organize the library: create, rename, move, merge and
  delete groups and folders, move, edit or remove tabs, and manage tags.

The tools are `library_overview`, `list_groups`, `get_groups`, `search_library`, `list_open_tabs` and
`list_changes` for reading, and `apply_changes`, `save_open_tabs`, `undo_last_change` and `restore_before_change`
for changes. Every tool returns typed results (an MCP `outputSchema` with `structuredContent`), so agents that call
tools directly and agents that write code against them (code mode) both work. All the changes in one
`apply_changes` call are applied together or not at all, and `dryRun` shows what a batch would do first.

### Snapshots, undo and restore

- Before every agent change, Tabula Rasa takes a snapshot of your library. Agent snapshots are kept apart from your
  other snapshots, up to **Agent snapshots to keep** in Settings, and show on the **Backups** page as "Before an
  agent change".
- If a change can't be saved, it is rolled back to that snapshot. If even that fails, agent changes pause and a
  notice offers to restore your library to just before the change.
- Each agent change shows a notice with **Undo** on the dashboard and in the side panel, and Ctrl+Z undoes it like
  one of your own changes.
- **Recent agent changes** in Settings lists what each agent did. **Restore to before this** puts the library back
  to how it was before a listed change, while that change's snapshot is still kept, and the restore can be undone
  too.

## Checks

```sh
npm run lint        # ESLint, including a rule that keeps UI text in the message catalogue
npm run coverage    # unit and component tests with coverage thresholds
npm run i18n:check  # the English message catalogue matches the code
npm run e2e         # end-to-end tests in Chromium against dist/ (needs `npx playwright install chromium` once)
node scripts/bench-fixture.mjs   # writes a 20,000-tab backup for trying performance by hand
```

CI runs the same checks from `.github/workflows/ci.yml`, which works on GitHub Actions and on a Forgejo runner with the `ubuntu-latest` label.

## Licence

MIT. See [LICENSE](LICENSE).

## Support

Tabula Rasa is free and open source. If it saves you time, you can help keep it going on Ko-fi. It is entirely
optional, and nothing in the app depends on it.

[![Support me on Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20Tabula%20Rasa-ff5e5b?logo=ko-fi&logoColor=white)](https://ko-fi.com/coreystruzan)

## Follow

- [Ko-fi](https://ko-fi.com/coreystruzan)
- [YouTube](https://youtube.com/coreystruzan)
- [X](https://x.com/coreystruzan)
- [LinkedIn](https://linkedin.com/in/coreystruzan)
