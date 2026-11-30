---
status: approved
---

# Requirements Specification: Tabula Rasa

## 1. Project Summary
Tabula Rasa is a free, open-source (MIT) Chrome extension that saves open tabs into named, dated groups on a dashboard page, then lets the user organize, search, restore and back them up. It reaches 1:1 feature parity with a competing tab saver extension, called "the reference extension" throughout these docs (closed source, see [app-findings.md](../../analysis/reference-extension/app-findings.md) and [design-findings.md](../../analysis/reference-extension/design-findings.md)), keeps the reference extension's basic layout and bold visual style, fixes the UX problems its users and reviewers report, and absorbs the best features of the list-style saver and the new-tab manager ([competitor-findings.md](../../analysis/reference-extension/competitor-findings.md)).

Priority fixes: tab groups and tab items are always draggable (the reference extension loses its drag handles after switching away from the first folder); folders can be renamed in several ways; folders can be dragged to arrange them; moving and editing take as few steps as possible; folders can nest. Every feature of the reference extension is included.

Deliberate deviations from the reference extension: no analytics or network calls of any kind (the reference extension sends anonymous analytics by default); no competitor names in the name, branding or docs (trademarks); no code or assets copied from the reference extension or the new-tab manager (closed / CC BY-NC-ND).

Source tags used below: **[Ref]** reverse-engineered from app-findings.md / design-findings.md; **[Fix]** fixes a reported problem in the reference extension; **[List]** / **[NewTab]** absorbed from the list-style saver / the new-tab manager in competitor-findings.md; **[New]** not present in any.

## 2. Requirements (EARS Format)

### REQ-1: Saving tabs
**User Story**: As a user with too many tabs, I want to save them into a group with one action, so that I free memory and can find them later.
Source: [Ref], [List] for exclusions and duplicates.

- **1.0.1 (Event-Driven)**: When the user clicks the toolbar icon (in "save" mode) or presses the save shortcut (default Ctrl/Cmd+Shift+1), the system shall save the current window's eligible tabs into one new group titled with the date and time, then close them.
- **1.0.2 (Ubiquitous)**: The system shall treat pinned tabs, tabs in native tab groups ("Include tab groups" setting, default on), extension pages of Tabula Rasa itself, and tabs whose site is on the excluded-sites list according to the user's settings when deciding eligibility.
- **1.0.3 (Event-Driven)**: When the user chooses a save action from the page or tab context menu, the system shall save exactly: this tab, selected (highlighted) tabs, all tabs, all tabs except this one, tabs to the left, tabs to the right, this tab group, this window (including pinned and grouped), or all windows.
- **1.0.4 (Ubiquitous)**: The system shall record for each saved tab its URL, title, favicon URL, pinned state, and native tab group (title, colour) when it had one.
- **1.0.5 (Optional Feature)**: Where "Reject duplicates" is enabled, the system shall skip tabs whose URL already exists in saved groups, except when the user saves a single tab explicitly.
- **1.0.6 (Optional Feature)**: Where "Save in background" is enabled, the system shall not switch to the dashboard after saving; otherwise it shall open or focus the dashboard.
- **1.0.7 (Optional Feature)**: Where the save notification is enabled, the system shall show a notification with the number of tabs saved and a button that opens the dashboard.
- **1.0.8 (Unwanted Behavior)**: If the storage write for a save cannot be confirmed, then the system shall not close the tabs and shall retry the write, reporting failure to the user after retries are exhausted.
- **1.0.9 (Event-Driven)**: When the user chooses "Exclude this site" from the context menu, the system shall add the site to a visible, editable excluded-sites list in Settings.
- **1.0.10 (Ubiquitous)**: The system shall let the user configure the toolbar click as: save all tabs, open the dashboard without saving, or open a quick popup.
- **1.0.11 (Optional Feature)**: Where auto-sort rules exist, the system shall file a newly saved group into the folder of the first matching rule.
- **1.0.12 (Optional Feature)**: Where "Show context menu items" is turned off, the system shall remove its context menu entries.

#### Acceptance Criteria
- **1.1**: With 5 normal tabs, 1 pinned tab and 2 tabs in a native group open, clicking the icon creates one group of 7 tabs (grouped tabs included, default setting) and leaves only the pinned tab and the dashboard open.
- **1.2**: Each context-menu save action saves exactly the tab set named by its label.
- **1.3**: Saved tabs retain URL, title, favicon, pinned flag and native group title/colour.
- **1.4**: With "Reject duplicates" on, saving a tab whose URL is already saved adds nothing; saving it via "Save this tab" still adds it.
- **1.5**: When a simulated storage write fails, no tab is closed and an error is reported.
- **1.6**: A site added via "Exclude this site" appears in Settings and its tabs are no longer saved by "save all"; removing it from the list restores normal behaviour.
- **1.7**: Each toolbar click mode does what its label says.
- **1.8**: A group whose tabs match an auto-sort rule lands in the rule's folder.

### REQ-2: Data model and persistence
**User Story**: As a user, I want my saved tabs, folders, tags, notes and settings kept safely on my device, so that nothing is lost and nothing leaves my machine.
Source: [Ref], [New] for schema versioning.

- **2.0.1 (Ubiquitous)**: The system shall store folders (nestable), groups, tabs, tags, settings and history locally in the browser with no account and no network calls.
- **2.0.2 (Ubiquitous)**: The system shall give every folder, group and tab a stable unique id and keep an explicit order for siblings.
- **2.0.3 (Ubiquitous)**: The system shall version its schema and migrate older data forward, taking a snapshot before any migration.
- **2.0.4 (Event-Driven)**: When data changes in any extension page or the service worker, the system shall update every other open dashboard, side panel and popup within one second without reload.
- **2.0.5 (Unwanted Behavior)**: If stored data fails validation on load, then the system shall not overwrite it, shall offer to restore the latest good snapshot, and shall keep the raw data for export.

#### Acceptance Criteria
- **2.1**: Saved data survives a browser restart and an extension update.
- **2.2**: A change made in one dashboard tab appears in a second dashboard tab without reloading.
- **2.3**: Loading data with an older schema version migrates it and a pre-migration snapshot exists afterwards.
- **2.4**: Corrupted stored data is not overwritten and a restore option is shown.
- **2.5**: The extension makes no network requests (verified by manifest: no host permissions, no remote code; and by code review/test).

### REQ-3: Dashboard layout
**User Story**: As a user switching from the reference extension, I want the same familiar dashboard layout, so that switching costs nothing.
Source: [Ref] layout, [Fix] density.

- **3.0.1 (Ubiquitous)**: The system shall show a header with the logo, a view switch (Saved Tabs / Starred / Recently Closed), a search box and a main menu (import, export, theme, settings, statistics, help).
- **3.0.2 (Ubiquitous)**: The system shall show a left sidebar with a filter box, an "All groups" entry with count, and the folder tree with counts, plus a "Live tabs" toggle (REQ-20).
- **3.0.3 (Ubiquitous)**: The system shall show a tag chip row, a toolbar (Collapse all / Expand all, Sort, Select, More menu) and a footer with totals ("N saved groups · M tabs") and quick buttons.
- **3.0.4 (Ubiquitous)**: The system shall lay out each group's actions on a single row at default width, moving lesser actions into an overflow menu rather than wrapping.
- **3.0.5 (Optional Feature)**: Where the user picks a density (Compact / Comfortable / Spacious), the system shall apply that spacing to rows, cards and sidebar.

#### Acceptance Criteria
- **3.1**: All header, sidebar, toolbar and footer elements listed above are present and functional.
- **3.2**: At 1280px wide, no group's action row wraps onto a second line.
- **3.3**: Switching density changes row heights in all views and persists.
- **3.4**: Footer totals match the data.

### REQ-4: Drag and drop that always works
**User Story**: As a user organizing hundreds of tabs, I want to drag anything anywhere at any time, so that organizing is fast and never blocked.
Source: [Fix] drag handles that disappear, [List] merge/new-group gestures, [NewTab] live tabs, [New] keyboard dragging.

- **4.0.1 (Ubiquitous)**: The system shall render a visible drag handle on every folder, group and tab item in every view, folder selection, filter, search and sort state where reordering is meaningful, and shall never remove handles as a side effect of navigation.
- **4.0.2 (Ubiquitous)**: The system shall allow dragging a tab within its group, to another group, to empty space (creating a new group), and onto a folder in the sidebar (creating a new group in that folder).
- **4.0.3 (Ubiquitous)**: The system shall allow dragging a group to reorder it, onto another group (merge, confirmed by drop indicator, undoable), and onto any folder in the sidebar, including folders not currently shown.
- **4.0.4 (Ubiquitous)**: The system shall allow dragging folders in the sidebar to reorder them and to nest them inside other folders, and to un-nest them.
- **4.0.5 (State-Driven)**: While a non-manual sort or a search filter is active, the system shall still allow dragging into folders and between groups, and shall explain (tooltip) that in-place reordering switches the view back to Manual order.
- **4.0.6 (Event-Driven)**: When several items are selected and one of them is dragged, the system shall move all selected items together.
- **4.0.7 (Ubiquitous)**: The system shall support keyboard dragging (focus handle, Space to lift, arrows to move, Space to drop, Esc to cancel) with screen-reader announcements.
- **4.0.8 (Ubiquitous)**: The system shall auto-scroll while dragging near edges, auto-expand a collapsed folder after hovering over it, and show a clear drop indicator.
- **4.0.9 (Unwanted Behavior)**: If a drop would create a cycle (a folder into its own descendant), then the system shall refuse the drop and show why.
- **4.0.10 (Ubiquitous)**: Every drag-and-drop change shall be undoable.

#### Acceptance Criteria
- **4.1**: After selecting the second, third and any other folder in the sidebar, every visible group and tab still shows a drag handle and can be dragged (regression test for the reference extension bug).
- **4.2**: Dragging a group onto a sidebar folder moves it there; dragging it onto another group merges them; dragging a tab to empty space creates a new group.
- **4.3**: Folders can be reordered and nested/un-nested by drag; dropping a folder into its own child is refused.
- **4.4**: With search or a non-manual sort active, a group can still be dragged into a folder.
- **4.5**: Dragging one of 3 selected tabs moves all 3.
- **4.6**: A group can be moved to a folder using only the keyboard.
- **4.7**: Each drag operation can be undone with Ctrl/Cmd+Z or the undo toast.

### REQ-5: Folders
**User Story**: As a user, I want nested folders I can create, rename, reorder and collapse easily, so that my groups stay organized.
Source: [Ref] folders and nesting, [Fix] rename and reorder.

- **5.0.1 (Ubiquitous)**: The system shall let the user create a folder from the sidebar "+" button, from a folder's menu (as subfolder), and from the "Move to folder" picker.
- **5.0.2 (Ubiquitous)**: The system shall let the user rename a folder by double-clicking its name, pressing F2 or Enter on a focused folder, choosing Rename from its right-click or "..." menu, and right after creating it (name field focused).
- **5.0.3 (Ubiquitous)**: The system shall support folders nested to any depth, with collapse/expand per folder that persists.
- **5.0.4 (Event-Driven)**: When the user selects a folder, the system shall show the groups in that folder (and, under a "include subfolders" toggle, in its subfolders) and remember the selection.
- **5.0.5 (Event-Driven)**: When the user deletes a folder, the system shall ask whether to keep its groups (moved to the parent) or delete them, and the action shall be undoable.
- **5.0.6 (Ubiquitous)**: The system shall let the user give a folder a colour and shall show group and tab counts per folder.
- **5.0.7 (Ubiquitous)**: The system shall let the user move a folder up/down/into another folder from its menu as a non-drag alternative.

#### Acceptance Criteria
- **5.1**: A folder can be renamed via double-click, F2, context menu and "..." menu; Enter saves, Esc cancels.
- **5.2**: A folder can be created at root and as a subfolder at 3+ levels deep.
- **5.3**: Selecting a folder filters groups; reloading keeps the selection.
- **5.4**: Deleting a folder with "keep groups" moves its groups to the parent; undo restores it.
- **5.5**: Folder collapse state persists across reloads.

### REQ-6: Group actions
**User Story**: As a user, I want every reference-extension group action available with fewer clicks, so that managing groups is quick.
Source: [Ref], [List] lock, [Fix] friction.

- **6.0.1 (Ubiquitous)**: Each group shall offer: Restore all, Restore as new window, Move to folder, Tags, Export group, Copy links, Lock/unlock, Star, Add window (append current window's tabs), Replace (replace contents with current window's tabs), Delete, Collapse/expand, and Note.
- **6.0.2 (Ubiquitous)**: The system shall let the user rename a group inline by clicking its title (single click when focused, or double-click), F2, or menu.
- **6.0.3 (Ubiquitous)**: The system shall show tab count and save date ("Today, 10:30", "Yesterday, 10:30", "Sep 26, 10:30") on each group.
- **6.0.4 (Ubiquitous)**: The system shall let the user write a multi-line note on a group (Shift+Enter newline, Enter saves, Esc cancels).
- **6.0.5 (State-Driven)**: While a group is locked, the system shall keep its tabs when they are restored and shall disable deleting the group until unlocked.
- **6.0.6 (Ubiquitous)**: Every group action shall also be reachable from a right-click context menu on the group.

#### Acceptance Criteria
- **6.1**: Each listed action performs its effect (verified per action).
- **6.2**: Group rename works via click/double-click, F2 and menu.
- **6.3**: Restoring a locked group keeps it intact; the delete button is disabled while locked.
- **6.4**: "Add window" appends the current window's eligible tabs; "Replace" replaces the group's tabs; both undoable.

### REQ-7: Tab items
**User Story**: As a user, I want to open, edit, star and remove individual saved tabs effortlessly.
Source: [Ref], [Fix] friction.

- **7.0.1 (Event-Driven)**: When the user clicks a tab item, the system shall open it in a new tab and remove it from the group unless the group is locked or "Keep tabs after restore" is on; Ctrl/Cmd/Shift-click and middle-click shall open it while keeping it.
- **7.0.2 (Ubiquitous)**: Each tab item shall show favicon (optional), title, domain, a star toggle, and on hover/focus a delete button and a "..." menu (edit title, edit URL, copy link, move to group, open in new window).
- **7.0.3 (Ubiquitous)**: The system shall let the user edit a tab's title inline (F2 / menu).

#### Acceptance Criteria
- **7.1**: Plain click opens and removes; modifier click and middle click open and keep; locked group keeps.
- **7.2**: Title and URL edits persist.
- **7.3**: Star toggles add/remove the tab from the Starred view.

### REQ-8: Restoring
**User Story**: As a user, I want restores to come back exactly as they were, the way I choose.
Source: [Ref], [List] restore settings.

- **8.0.1 (Ubiquitous)**: The system shall restore pinned state and native tab groups (title, colour) when restoring a group.
- **8.0.2 (Ubiquitous)**: The system shall provide settings: "Remove from list after restore" (default on), "Restore all opens in": current window / new window / new window unless the dashboard is the only tab (default), "Open restored tabs in background".
- **8.0.3 (Event-Driven)**: When the user restores a group as a native tab group, the system shall create a Chrome tab group with the saved title and colour.
- **8.0.4 (Unwanted Behavior)**: If a tab cannot be opened (e.g. a privileged URL), then the system shall skip it, keep it in the list, and continue with the rest.

#### Acceptance Criteria
- **8.1**: Restoring a group saved from a native tab group recreates the group with the same title and colour.
- **8.2**: Each restore setting changes behaviour as labelled.
- **8.3**: A group containing a chrome:// URL restores the other tabs and keeps the failed one.

### REQ-9: Selection and bulk actions
**User Story**: As a user, I want to select many tabs or groups and act on them at once.
Source: [Ref], [List].

- **9.0.1 (Ubiquitous)**: The system shall support selecting tabs and groups with checkboxes, Shift-click ranges and Ctrl/Cmd-click toggling, and select all visible.
- **9.0.2 (State-Driven)**: While items are selected, the system shall show an action bar with: Restore, Delete, Move (to new group with optional name and folder, or to existing group), Merge (groups), Star, Tag, Copy as "Title - URL" / "URL only" / "Markdown" / OneTab text, Export.
- **9.0.3 (Ubiquitous)**: Bulk actions shall be undoable.

#### Acceptance Criteria
- **9.1**: Shift-click selects a range; the action bar shows the selection count.
- **9.2**: Each bulk action applies to exactly the selection.
- **9.3**: Copy formats produce the documented text.

### REQ-10: Search and command palette
**User Story**: As a user with thousands of saved tabs, I want to find anything in seconds, by mouse or keyboard.
Source: [Ref] search and omnibox, [List] `/`, [NewTab] palette and operators.

- **10.0.1 (Event-Driven)**: When the user types in the search box, the system shall filter groups to those with matching tabs (title, URL, domain, group title, note), highlight matches, and show a match count; "×" or Esc clears.
- **10.0.2 (Ubiquitous)**: Search shall ignore case and accents and support operators: `#folder`, `@tag`, `is:starred`, `is:locked`, `a|b` (either).
- **10.0.3 (Event-Driven)**: When the user presses `/`, the system shall focus search; Ctrl/Cmd+K shall open a command palette that finds tabs, groups, folders and commands.
- **10.0.4 (Event-Driven)**: When the user types the omnibox keyword `tr` followed by a query in the address bar, the system shall suggest matching saved tabs and open the chosen one.
- **10.0.5 (Ubiquitous)**: The sidebar filter box shall filter folder and group names.

#### Acceptance Criteria
- **10.1**: Searching "react" in a 27-tab dataset shows only groups with matches and highlights them.
- **10.2**: Each operator filters as documented.
- **10.3**: `/` focuses search; Ctrl/Cmd+K opens the palette; selecting a result opens/navigates to it.
- **10.4**: Omnibox suggestions list matching saved tabs.

### REQ-11: Sorting
**User Story**: As a user, I want to sort groups and tabs without losing my manual order.
Source: [Ref].

- **11.0.1 (Ubiquitous)**: The system shall sort groups by date (newest/oldest), title, tab count, or Manual; and tabs within groups by title, URL/domain, or Manual. Sorting shall not change stored manual order.

#### Acceptance Criteria
- **11.1**: Each sort orders correctly; choosing Manual restores the dragged order.

### REQ-12: Starred view
**User Story**: As a user, I want my starred groups and tabs in one place.
Source: [Ref].

- **12.0.1 (Ubiquitous)**: The Starred view shall list starred groups and individually starred tabs from all groups, with the same search, sort, tag and folder filters.

#### Acceptance Criteria
- **12.1**: Starring a tab or group adds it to Starred; unstarring removes it.

### REQ-13: Recently closed history
**User Story**: As a user who closed something by accident, I want a long history of closed tabs.
Source: [Ref].

- **13.0.1 (Event-Driven)**: When a browser tab closes (not by Tabula Rasa saving it), the system shall record its URL, title and time in history if history is enabled (default on).
- **13.0.2 (Ubiquitous)**: The system shall keep history for a configurable 1-365 days (default 30) and purge older entries daily.
- **13.0.3 (Ubiquitous)**: The Recently Closed view shall group entries by day with filters Today / Yesterday / Last 7 days / Last 30 days / All, and let the user restore, save into a group, or delete entries.

#### Acceptance Criteria
- **13.1**: Closing a tab adds a history entry; saving via Tabula Rasa does not.
- **13.2**: Entries older than the retention are purged.
- **13.3**: Filters and restore/save/delete work.

### REQ-14: Undo and redo
**User Story**: As a user, I want to undo any mistake.
Source: [Ref], [New] redo.

- **14.0.1 (Event-Driven)**: When the user performs any change (delete, restore-with-removal, move, merge, rename, import, bulk action), the system shall show an undo toast and push the change onto an undo history (at least 50 steps, kept across reloads).
- **14.0.2 (Ubiquitous)**: Ctrl/Cmd+Z shall undo and Ctrl/Cmd+Shift+Z shall redo, outside text fields.
- **14.0.3 (Ubiquitous)**: The system shall not ask for confirmation on undoable actions; it shall confirm only on irreversible ones (delete all, replace on import, which also take a backup first).

#### Acceptance Criteria
- **14.1**: Deleting a group then pressing Undo restores it in the same position.
- **14.2**: Redo re-applies the change.
- **14.3**: Undo history survives a dashboard reload.

### REQ-15: Import, export and sharing
**User Story**: As a user moving from other tools, or backing up, I want lossless, portable import and export.
Source: [Ref], [List] format, [NewTab] backups, [New] standalone HTML.

- **15.0.1 (Ubiquitous)**: The system shall export everything as lossless JSON (folders, groups, tabs, tags, notes, stars, locks, settings).
- **15.0.1a (Note)**: Other apps are named in this requirement only for import and export interoperability.
- **15.0.2 (Ubiquitous)**: The system shall import Tabula Rasa JSON, TheTab JSON export (best effort), OneTab text (`URL | Title`, blank line between groups, bare URLs accepted), Session Buddy JSON, Tab Session Manager JSON, Toby JSON, and plain URL lists, choosing Merge or Replace (Replace takes a backup first).
- **15.0.3 (Event-Driven)**: When the user drops an export file onto the dashboard, the system shall offer to import it.
- **15.0.4 (Ubiquitous)**: The system shall export a group or selection as bookmarks HTML, Markdown, CSV, URL list, OneTab text, or a standalone shareable HTML page.
- **15.0.5 (Unwanted Behavior)**: If an import contains invalid lines or entries, then the system shall import the valid ones and report how many were skipped.

#### Acceptance Criteria
- **15.1**: Export then import (Replace) into an empty profile reproduces identical data.
- **15.2**: Each import format parses its sample fixture correctly, including titles containing " | ".
- **15.3**: Each per-group export format produces valid output for its fixture.
- **15.4**: Dropping a file triggers import.

### REQ-16: Backups and data safety
**User Story**: As a user who has lost tabs to other extensions, I want backups I don't have to think about.
Source: [Ref], [NewTab] time machine, [List] complaints.

- **16.0.1 (Ubiquitous)**: The system shall keep rolling automatic local snapshots (on change, at most every 5 minutes, keeping a configurable number, default 20) and a snapshot before every update, migration, import-replace and delete-all.
- **16.0.2 (Ubiquitous)**: The system shall provide a Backups screen listing snapshots with date, group and tab counts, with Restore (undoable) and Download.
- **16.0.3 (Optional Feature)**: Where scheduled file backups are enabled (daily/weekly), the system shall write a JSON backup into a "tabula-rasa-backups" folder in Downloads (optional downloads permission), keeping the last N.
- **16.0.4 (Optional Feature)**: Where the sync safety net is enabled (default on), the system shall mirror the most recent groups into browser sync storage within quota and offer to restore them when local data is empty.
- **16.0.5 (Optional Feature)**: Where the bookmark mirror is enabled (default off), the system shall mirror groups one-way into a "Tabula Rasa" bookmarks folder, touching nothing else (optional bookmarks permission).
- **16.0.6 (Optional Feature)**: Where crash protection is enabled, the system shall snapshot all open windows' tabs every 5 minutes and offer to recover them after a crash.
- **16.0.7 (Ubiquitous)**: The system shall show storage usage and warn when a backup has not succeeded recently.

#### Acceptance Criteria
- **16.1**: Making changes creates snapshots no more than once per 5 minutes; the oldest beyond the limit are pruned.
- **16.2**: Restoring a snapshot replaces data and is undoable.
- **16.3**: With empty local data and a sync mirror present, the restore offer appears.
- **16.4**: The bookmark mirror creates and updates only its own folder.
- **16.5**: Scheduled backups write files on schedule (alarm-driven).

### REQ-17: Side panel and popup
**User Story**: As a user, I want my saved tabs beside the page I'm on, and quick actions from the toolbar.
Source: [Ref] side panel, [List] quick list.

- **17.0.1 (Event-Driven)**: When the user presses Ctrl/Cmd+Shift+2 or clicks "Open side panel", the system shall open a side panel with search, tag chips, collapsible groups, tab items with drag handles, select mode, and buttons to open the full dashboard and help.
- **17.0.2 (Ubiquitous)**: The side panel shall support opening, starring, deleting, moving and dragging tabs and groups, and saving the current tab/window.
- **17.0.3 (Optional Feature)**: Where the toolbar click is set to "popup", the system shall show a popup with save actions (all, this tab, window, all windows), a search box, and starred items.

#### Acceptance Criteria
- **17.1**: The side panel opens via shortcut and button and lists saved groups.
- **17.2**: Drag handles work in the side panel.
- **17.3**: Popup save actions work.

### REQ-18: Tags
**User Story**: As a user, I want coloured tags on groups and quick filtering by tag.
Source: [Ref].

- **18.0.1 (Ubiquitous)**: The system shall let the user create, rename, recolour and delete tags, assign several tags to a group, and filter by clicking a tag chip (multiple chips combine with AND).
- **18.0.2 (Ubiquitous)**: The system shall ship default tags Work, Personal, Research, Shopping, Reading that the user may delete permanently.

#### Acceptance Criteria
- **18.1**: Tag CRUD works and persists; deleted default tags do not reappear.
- **18.2**: Clicking chips filters groups.

### REQ-19: Auto-sort rules
**User Story**: As a user, I want saved tabs filed into folders automatically.
Source: [Ref].

- **19.0.1 (Ubiquitous)**: The system shall let the user define ordered rules (match domain / URL contains / title contains / regex) mapping to a folder (and optional tag); the first matching rule wins; rules are included in backups.
- **19.0.2 (Event-Driven)**: When a save produces tabs matching different rules, the system shall split them into one group per destination folder.

#### Acceptance Criteria
- **19.1**: Rules apply in order with first-match-wins; tabs matching no rule stay in the default group.

### REQ-20: Live tabs panel
**User Story**: As a user, I want to see my open tabs and tab groups next to my saved ones and drag them straight in.
Source: [NewTab].

- **20.0.1 (Ubiquitous)**: The dashboard shall offer a toggleable panel listing open windows, their tabs and native tab groups, updating live.
- **20.0.2 (Event-Driven)**: When the user drags a live tab or live tab group onto a saved group, a folder, or empty space, the system shall save it there (and close it if "close on save" is on).

#### Acceptance Criteria
- **20.1**: Opening/closing a browser tab updates the panel.
- **20.2**: Dragging a live tab group onto a folder saves it as a group with its title and colour.

### REQ-21: Statistics
**User Story**: As a user, I want to see how much I've saved and my tab habits.
Source: [Ref].

- **21.0.1 (Ubiquitous)**: The system shall show a statistics page with: totals, 30-day saved/restored activity chart, weekly heatmap, top domains, estimated memory saved, streaks, levels and achievements.

#### Acceptance Criteria
- **21.1**: Statistics are computed from local activity data and match fixtures.

### REQ-22: Settings
**User Story**: As a user, I want every behaviour configurable in one searchable place.
Source: [Ref], [List].

- **22.0.1 (Ubiquitous)**: The system shall provide a settings page with a section sidebar and a search box (case- and accent-insensitive) covering every setting named in this document, plus: theme (light/dark/system), style (Bold / Minimal), density, reduce motion (default follows OS), show site icons, open dashboard on browser start, startup tab, show "what's new" after updates (default off), language, and a Keyboard Shortcuts section that lists shortcuts and links to the browser's shortcut manager.
- **22.0.2 (Ubiquitous)**: Settings shall apply immediately and sync across open pages.

#### Acceptance Criteria
- **22.1**: Each setting persists and changes the behaviour it names.
- **22.2**: Searching settings finds a setting by any word in its label.

### REQ-23: Onboarding and updates
Source: [Ref].

- **23.0.1 (Event-Driven)**: When the extension is first installed, the system shall open a welcome page with four short steps (save, find, organize, back up) and an optional "Save my open tabs now" demo; it shall never save or close tabs without the user's action.
- **23.0.2 (Optional Feature)**: Where "Show what's new" is on, the system shall open release notes after an update.

#### Acceptance Criteria
- **23.1**: Installing opens the welcome page; no tabs are closed until the user clicks.

### REQ-24: Visual style and theming
Source: [Ref] design-findings, [Fix] density and motion.

- **24.0.1 (Ubiquitous)**: The system shall follow the reference extension's bold visual language (2px borders, square corners, uppercase tracked labels, blue primary, dark and light themes) under the "Bold" style, and offer a softer "Minimal" style.
- **24.0.2 (Optional Feature)**: Where reduce motion is on, the system shall disable hover and drag animations.

#### Acceptance Criteria
- **24.1**: Light, dark and system themes switch instantly; Bold and Minimal styles both render all views.
- **24.2**: With reduce motion on, no CSS transitions run.

### REQ-25: Accessibility and keyboard
Source: [New], [Ref] side-panel keyboard support.

- **25.0.1 (Ubiquitous)**: All functions shall be operable by keyboard, with visible focus, ARIA roles for tree/list/menus, and WCAG 2.1 AA contrast in both themes.
- **25.0.2 (Ubiquitous)**: The system shall provide keyboard shortcuts on the dashboard (/, Ctrl/Cmd+K, Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Del, F2, Enter, Esc, J/K to move focus, X to select) and a "?" overlay listing them.
- **25.0.3 (Ubiquitous)**: The sidebar text shall scale with browser zoom like the rest of the page.

#### Acceptance Criteria
- **25.1**: The core flows (save, find, move to folder, rename folder, restore, undo) are completable by keyboard alone.
- **25.2**: Automated axe checks report no serious violations on the dashboard.

### REQ-26: Performance
Source: [Ref] virtualization, [List] reviews.

- **26.0.1 (Ubiquitous)**: The dashboard shall stay responsive (first render < 500 ms, search keystroke < 100 ms, drag at 60 fps) with 20,000 saved tabs in 1,000 groups, using list virtualization.

#### Acceptance Criteria
- **26.1**: A benchmark fixture of 20,000 tabs renders and searches within the budgets on a mid-range laptop.

### REQ-27: Low-friction editing
**User Story**: As a user, I want moving and editing to take the fewest possible steps, so that organizing tabs stays fast.
Source: [Fix] friction in the reference extension.

- **27.0.1 (Ubiquitous)**: Every name (folder, group, tab title, tag) shall be editable in place without opening a dialog.
- **27.0.2 (Ubiquitous)**: Every item shall have a right-click context menu with all its actions, including "Move to..." with a searchable folder/group picker that can create a new folder inline.
- **27.0.3 (Ubiquitous)**: Undoable actions shall never ask for confirmation (see REQ-14).
- **27.0.4 (Ubiquitous)**: Moving any item to any destination shall take at most one drag or three keystrokes/clicks.

#### Acceptance Criteria
- **27.1**: Each item type can be renamed in place.
- **27.2**: "Move to..." picker can create a folder and move into it in one flow.
- **27.3**: No confirmation dialog appears for undoable actions.

### REQ-28: Privacy and permissions
Source: [New] (deviation from the reference extension), [Ref] permission complaints.

- **28.0.1 (Ubiquitous)**: The system shall send no analytics, telemetry or other network traffic, load no remote code, and request no host permissions.
- **28.0.2 (Ubiquitous)**: The system shall request bookmarks and downloads only as optional permissions at the moment the user enables a feature that needs them.

#### Acceptance Criteria
- **28.1**: The manifest has no host permissions and lists bookmarks and downloads only under optional permissions.

### REQ-29: Internationalization
Source: [Ref] 55 languages (parity gap, see open questions).

- **29.0.1 (Ubiquitous)**: All user-visible strings shall come from `_locales` message files so translations can be added without code changes; English ships first.

#### Acceptance Criteria
- **29.1**: No hard-coded UI strings outside the message catalogue (lint check).

## 3. Open questions
- **Languages**: The reference extension ships 55 languages. v1 ships English with the full i18n pipeline; machine-translated catalogues can be added. Is English-first acceptable?
- **Gamification**: The reference extension's 19 achievements are not public; ours are designed from scratch.
- **Licence**: MIT assumed.
- **Sync to your own storage** (GitHub Gist, Drive, WebDAV) is recommended for a later release (the reference extension has none; the new-tab manager's best feature).
