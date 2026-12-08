# Changelog

All notable changes to Tabula Rasa are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed
- Saving no longer makes the saving page reload its own change as if another page made it, and quick edits no longer
  briefly show the earlier value.

## 1.0.0 - 2026-12-07

### Added
- A "Built with SpecDevShip" credit link in Settings > About and in the README.
- Privacy wording in the app and docs now says that nothing leaves your computer without your permission, and that a
  cloud-based AI agent sends what it reads to its provider.
- An optional way to support the project: an About section at the bottom of Settings shows the version, a link to the
  source code and issues, and a Ko-fi link, and the dashboard menu has a "Support on Ko-fi" entry. Both open the page in
  a new tab only when clicked; nothing is asked for, locked or reminded about, and the extension still makes no network
  requests of its own.
- Duplicate saved tabs: "Duplicate" in a tab's menu, the D key on a focused tab, and a Duplicate button in the
  selection bar copy one tab or many. Each copy sits right after its original in the same group (the star is not
  copied), works in locked groups, and one Undo reverses it.
- A "New group" button at the top of the group list creates an empty group in the open folder, or in Unfiled from
  All groups and Unfiled.
- Save incognito tabs: a new setting, "Include incognito tabs when saving" in Settings under Saving, is off by
  default. Choose "Yes, and ask every time" to have saves you start keep incognito tabs open and ask whether to
  save them, or "Yes, automatically" to save them in their own "Incognito – <date>" group. The question comes as a
  notification with Save them and Leave open; if notifications are blocked it also shows a badge on the toolbar button
  and a banner in the popup and dashboard. Chrome only shows incognito tabs to the extension when "Allow in
  incognito" is on, and Settings says whether it is. Saved incognito tabs are stored permanently in your library,
  backups and exports. History, automatic backups, crash protection, the Live panel and agent saves still skip them.
- Agent access: AI agents on your computer can read and organize your library through a local MCP connector in
  `mcp/`, which talks to the extension through Chrome's native messaging. Turn it on in Settings under Agent access,
  as Read only or Read and change. Every agent change is snapshotted first and rolled back if it can't be saved; it
  shows a notice with Undo, appears in Recent agent changes with Restore to before this, and its snapshot is listed
  on the Backups page. Agent snapshots have their own limit, so they never push out your other snapshots. Tools
  return typed results, so agents that write code against them work too. See "Agent access" in the README.
- Rename the open folder from its heading above the groups: double-click the name or press the pencil button beside
  it, then Enter to save or Esc to cancel. It works in the side panel too, and for a folder hidden inside a collapsed
  parent in the folder tree.
- The folder pane on the dashboard can be resized by dragging its right edge, or from the keyboard by focusing the
  edge and using the arrow keys, Home and End. The width is kept, matches "Sidebar width in pixels" in Settings, and
  a double-click on the edge resets it. On a narrow window the pane takes at most half the width.

### Changed
- Saving tabs from several windows at once (All windows from the toolbar menu, the dashboard or the right-click
  menu, and agent saves) now makes one group per window, titled "<date> – Window 1", "<date> – Window 2" and so on,
  instead of one big group. Auto-sort rules still apply inside each window, and saving into an existing group is not
  split. It is on by default; turn off "Save each window as its own group" in Settings under Saving to get a single
  group again. Groups saved earlier are not split, since a saved tab doesn't record its window.
- The toolbar button now opens the save menu by default on new installs, so a first click offers This tab, This
  window and All windows instead of saving and closing every tab. Installs that already have a toolbar setting keep
  it, and "Save all tabs" is still one change away in Settings.

### Fixed
- The sync safety net no longer rewrites its copy in sync storage after every library change when the mirrored
  groups are the same. Chrome reads stored data back with its keys in a different order, so the check for changes
  never matched; it now ignores key order. The time shown under Backups for the last mirror now moves only when the
  mirrored groups change.
- Turning on Agent access for the first time no longer fails with "chrome.runtime.connectNative is not a function".
  Chrome doesn't give an already-running extension the connector API when the permission is granted, so Settings now
  says the extension needs a restart and offers a **Restart Tabula Rasa** button; after it, the connector connects on
  its own. A step-by-step guide to setting up agent access is in `docs/agent-access.md`.
- Connector tests: the mcp/ unit tests now run on Windows (they listened on socket files, which Windows can't do,
  and now use a named pipe there), and CI runs them on a Windows runner. Tests and CI only; nothing changes for users.
- Browser tests: the library drag test, the "stored Save all tabs" test and the 20,000-tab speed check no longer fail
  at random (they clicked inside the drag library's click guard, raced the install setup, and allowed too little time on
  slow CI runners). Tests only; nothing changes for users.
- Browser tests: the sub-folder drop tests no longer fail at random (they clicked a folder inside the drag
  library's 50 ms click guard after a drop), and the native host test is skipped on Windows, where Chromium reads
  host manifests from the registry. Tests only; nothing changes for users.
- A folder dropped on the line between two folders in the Folders pane now lands at the level of that line, so a
  sub-folder can go back to the top level by dropping it between two top-level folders. A line between or after the
  rows of a sub-folder list still puts the folder in that list, and moving sideways while dragging still nests or
  un-nests it.
- A tab group can now be dropped onto a sub-folder in the Folders pane while its parent folder is open, or after
  it was open. The sub-folder highlights while the group hovers over it, as top-level folders do. The Unfiled row
  now takes dropped groups and tabs too.
- The toolbar save menu now opens at its full width, so This tab, This window and All windows each fit on their
  own button instead of overlapping.
- Saved `chrome://` pages such as `chrome://extensions/` now reopen, and leave the list when "Remove tabs from the
  list" is on. Only pages Chrome won't let an extension open are kept, and a message now says when a tab is kept,
  including a `file://` link that needs "Allow access to file URLs" turned on.
- Refreshing a page in dark mode no longer flashes the light theme first. The saved theme, style, density and motion
  settings now apply before the page first paints, so Minimal style and Compact density no longer jump either.
- Group cards in a narrow side panel no longer crowd: the star, lock and delete buttons move into the More menu,
  Restore shows its icon only when space is tight, and the title, date and folder stay readable instead of hiding
  behind the buttons.
- Grey text on selected and active rows now meets WCAG AA contrast in both themes.
- Text typed straight after pressing `/` now lands in the search box instead of being lost.
- Saving or cancelling a rename with Enter or Esc keeps keyboard focus on the row instead of dropping it.

## 0.1.0 - 2026-12-01

First release. Chrome only (Manifest V3).

### Added
- Save the current tab, selected tabs, the whole window or every window into groups, from the toolbar, the right-click
  menu, keyboard shortcuts (Ctrl/Cmd+Shift+1 saves the window) or the live tabs panel. Pinned tabs and excluded sites
  can be skipped, and duplicates are handled by a setting.
- Nested folders with optional colours. Rename a folder by double-click, F2 or its menu; reorder, nest and un-nest folders by dragging, with
  the nesting depth following how far the folder is dragged sideways; Alt+arrow keys do the same from the keyboard.
- Drag handles on every folder, group and tab in every view, whatever folder is open, whatever is searched and however
  the list is sorted. Drag groups onto folders, tabs between groups, onto a "new group" zone or onto another group to
  merge; drag several selected items at once; drag open tabs, tab groups and windows in from the live tabs panel.
- Search as you type across titles, links and notes, accent- and case-insensitive, with `"phrases"`, `-exclusions`,
  `a|b`, `#folder`, `@tag` and `is:starred` / `is:locked` / `is:pinned`. A command palette (Ctrl/Cmd+K) and an
  address-bar keyword (`tr`).
- Sort groups by your own order, newest, oldest, title or tab count, and tabs by your own order, title or website.
- Group actions: rename, note, star, lock, tag, collapse, restore (here or in a new window, optionally keeping the
  group), move, merge, add or replace with the current window's tabs, copy in several formats and delete. Edit a saved
  tab's title or link in place; links are checked before they are saved.
- Undo and redo for every change, with a toast after each action.
- Starred view, Recently closed history with restore, tags with filter chips, and auto-sort rules that file new groups
  by site, title or URL pattern.
- Import Tabula Rasa JSON, TheTab's JSON export, OneTab text (URL | Title), Session Buddy, Tab Session Manager, Toby and
  plain link lists, by choosing a file, pasting text or dropping a file anywhere on the dashboard. Merge or Replace
  (Replace takes a snapshot first); invalid entries are skipped and counted.
- Export everything as lossless JSON, or a group or selection as OneTab text, Markdown, CSV, bookmarks HTML, a link list
  or a standalone shareable HTML page.
- Backups: rolling local snapshots with one-click restore (undoable), optional scheduled backup files in Downloads, a
  sync safety net that offers to restore recent groups when local data is empty, an optional one-way bookmarks mirror
  and crash recovery for open windows.
- Side panel (Ctrl/Cmd+Shift+2), toolbar popup, statistics, searchable settings, a welcome page and a What's new page.
- Light and dark themes, full keyboard use with a shortcuts overlay (?), screen-reader announcements for drag and drop,
  and every user-visible string in the message catalogue.
- Stays responsive with 20,000 saved tabs: the first screen renders a slice and the rest loads as you scroll.
