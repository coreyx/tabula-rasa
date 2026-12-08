# Set up agent access

Agent access lets an AI agent on your computer, such as Claude Code, read and organize your Tabula Rasa library. The agent talks to a small connector program on your computer, and the connector talks to the extension through Chrome. Nothing leaves your computer without your permission, and when it does through agent access, it goes only to your AI agent. With a cloud-based agent, what the agent reads is sent to that agent's provider; use a local AI model for complete privacy. Agent access is **off** until you turn it on, and you can turn it off again at any time.

This guide takes about ten minutes. For the list of tools and the technical details, see the [Agent access section of the README](../README.md#agent-access).

## What you need

- **Tabula Rasa** loaded in Chrome (see [Install a release](../README.md#install-a-release)).
- **Node.js 22 or later.** Check with `node --version`.
- **A copy of the Tabula Rasa source** (a clone or an unzipped download) to run the installer from. You only need it for the install step.
- **An agent** that supports MCP servers started as a local program (stdio), for example Claude Code.

## Step 1: Install the connector

1. In Chrome, open Tabula Rasa's **Settings** and find **Agent access**. Note the **Extension ID** and the install command shown there.
2. In a terminal, go to your copy of the source and run the command from Settings. It looks like this:

   ```sh
   npm ci
   npm run mcp:install -- --extension-id <your extension ID>
   ```

3. The installer builds the connector, copies it to a folder of your own, registers it with Chrome for this extension only, and prints two things you need next:
   - the **install folder**, and
   - an **MCP configuration** for your agent.

   Keep that output open. The folder is `%LOCALAPPDATA%\TabulaRasa\mcp` on Windows, `~/Library/Application Support/TabulaRasa/mcp` on macOS and `~/.local/share/tabula-rasa/mcp` on Linux.

You can move or delete the source copy afterwards; the installed connector doesn't depend on it.

## Step 2: Turn on agent access

1. Back in **Settings → Agent access**, choose **Read only** or **Read and change** (see [Access levels](#access-levels)).
2. Chrome asks for permission to let Tabula Rasa talk to the connector. Allow it.
3. The first time you turn it on, Settings may say **Chrome needs to restart Tabula Rasa to finish turning on agent access**. Click **Restart Tabula Rasa**. Its open pages close; your library and settings are kept. Reopen **Settings → Agent access**.
4. The status should read **Waiting for an agent**.

If you decline Chrome's prompt, the level stays **Off**. Choose it again to be asked again.

## Step 3: Add the connector to your agent

### Claude Code

Run this in a terminal, using the two paths from the installer's output. The first is your Node.js program, the second is `tabula-rasa-mcp.mjs` inside the install folder:

```sh
claude mcp add --scope user tabula-rasa -- "<path to node>" "<install folder>/tabula-rasa-mcp.mjs"
```

`--scope user` makes it available in all your projects. Leave it out to add it to the current project only. Then restart Claude Code, or reload its MCP servers; sessions that were already running don't see new servers. `claude mcp list` should show `tabula-rasa` as connected.

If you don't know where Node is, `where.exe node` (Windows) or `which node` (macOS, Linux) shows it. Use the same Node 22 or later that you used to install.

### Other agents

Most agents take an `mcpServers` entry like the one the installer printed. Add it to your agent's MCP configuration, using the paths from your own output:

```json
{
  "mcpServers": {
    "tabula-rasa": {
      "command": "<path to node>",
      "args": ["<install folder>/tabula-rasa-mcp.mjs"]
    }
  }
}
```

On Windows, write backslashes doubled in JSON (`C:\\Program Files\\nodejs\\node.exe`).

### An agent inside WSL, with Chrome on Windows

Run the installer from Windows (PowerShell or a Windows terminal), not from inside WSL. Give the agent in WSL the second configuration the installer prints. It starts the Windows copy of Node through WSL so the connector runs next to Chrome:

```json
{
  "mcpServers": {
    "tabula-rasa": {
      "command": "/mnt/c/Program Files/nodejs/node.exe",
      "args": ["C:\\Users\\<you>\\AppData\\Local\\TabulaRasa\\mcp\\tabula-rasa-mcp.mjs"]
    }
  }
}
```

## Step 4: Try it

1. Start your agent. In **Settings → Agent access** the status changes to **Connected**, with the agent's name.
2. Ask the agent to describe your library. It should report your folders and groups.
3. With **Read and change**, ask it for something small, such as creating a group called "Test". A notice with **Undo** appears on the dashboard and in the side panel. Press **Undo** and the group disappears.

## Access levels

- **Off**: agents can't reach your library. This is the default.
- **Read only**: agents can read your groups, folders and tags, search them and list your open tabs. They can't change anything.
- **Read and change**: agents can also save open tabs and organize your library: create, rename, move, merge and delete groups and folders, edit or remove tabs, and manage tags.

You can switch between levels at any time; no reinstall is needed.

## If an agent changes something you didn't want

- Before every agent change, Tabula Rasa saves a snapshot of your library.
- Each change shows a notice with **Undo**, and Ctrl+Z undoes it like one of your own changes.
- **Settings → Agent access → Recent agent changes** lists what each agent did. **Restore to before this** puts your library back to how it was before that change, as long as its snapshot is still kept. You can undo the restore too.
- Snapshots appear on the **Backups** page as "Before an agent change". **Agent snapshots to keep** in Settings sets how many are kept.
- If a change can't be saved and can't be rolled back, agent changes pause and a notice offers **Restore** or **Dismiss**.

## Troubleshooting

The status line in **Settings → Agent access** tells you what is wrong. Press **Check again** after fixing anything.

| What you see | What it means and what to do |
|---|---|
| Chrome needs to restart Tabula Rasa to finish turning on agent access | Chrome has accepted the permission but only makes the connector available to a freshly started extension. Click **Restart Tabula Rasa**. It closes the extension's open pages once, then connects by itself. You normally only see this the first time. |
| Chrome has not granted Tabula Rasa permission to talk to the connector | You declined the prompt, or the permission was removed. Turn Agent access off and on again and allow it. |
| Connector not installed. Follow the steps below to set it up. | Chrome can't find the connector. Run the installer again (Step 1); the setup steps are in the **Set up the connector** section just below the status. |
| The connector is installed for a different copy of Tabula Rasa | The install is tied to a different extension ID, which happens when you load the extension from a different folder. Run the installer again with the ID shown in Settings. |
| Another Chrome profile is using agent access | Only one profile can hold the connector at a time. Turn agent access off in the other profile, then press **Check again**. |
| The connector stopped (…) | Tabula Rasa retries on its own. If it keeps happening, run `node <install folder>/tabula-rasa-mcp.mjs status` and read what it says. |
| Stays on **Waiting for an agent** | The connector is fine; no agent has started it yet. Check the agent's MCP configuration and restart the agent. `claude mcp list` shows Claude Code's view. |
| The agent fails to connect right after it starts | The connector can report "waiting" a moment before it is ready. Start the agent again. |
| The agent's changes are refused | The level is **Read only**. Choose **Read and change**. |

To check the connector from a terminal, run `node <install folder>/tabula-rasa-mcp.mjs status`. It reports whether the connector, Chrome's registration and the secret are in place, and whether Tabula Rasa can be reached.

## Remove it

1. In Tabula Rasa, set Agent access to **Off**.
2. In your copy of the source, run `npm run mcp:uninstall`.
3. Remove the `tabula-rasa` entry from your agent. For Claude Code: `claude mcp remove tabula-rasa --scope user`.

Your library and its snapshots are not touched.
