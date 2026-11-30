# App Findings: Reference extension (a competing tab saver), v3.25.x

The subject is a competing, closed-source tab saver extension, called "the reference extension" throughout these docs.

## Inputs used
- Official site: home, changelog (public up to v3.20.0, Sep 3 2026), permissions page, help center, getting-started, community FAQ, blog, converter tool. **documented**
- Chrome Web Store listing (v3.25.22, Nov 30 2026). Review text via extpose.com mirror (the store's /reviews page is blocked to automated fetch). **documented / third-party**
- Firefox AMO listing and all 6 reviews (v3.25.22.0). **documented / third-party**
- Product screenshots viewed directly: `hero/saved-tabs-1600.webp` (dark), `getting-started/saved-tabs-light.webp` (light), `getting-started/side-panel.webp`, AMO preview 415118. **observed (marketing screenshots of the real UI)**
- NOT available: a running instance (no Chromium in the build sandbox, and we did not install the closed-source extension), source code (closed, "All Rights Reserved"), changelog for 3.21-3.25, any video.
- The drag-handle bug comes from first-hand use of the reference extension; it isn't documented publicly.
- Atomic findings: none (prose only).

## Feature inventory
Legend: [D] documented on site/store, [CL] changelog only, [R] reviews only, [O] observed in screenshots, [U] user report.

### Saving
- One-click save: toolbar icon or Ctrl/Cmd+Shift+1 saves all unpinned, ungrouped tabs into one new dated group and closes them. [D]
- "Include tab groups" setting (default on since 3.19.2): native tab groups saved with name and colour. [CL]
- Context menu (page and tab strip): save this tab, all tabs, selected tabs, tabs to the left, tabs to the right, every other tab (all except this), this tab group, this window, all windows. [D][CL]
- "Save whole window" mode includes pinned tabs and groups. [CL]
- Background saving (don't switch to the list after saving), per action. [CL]
- Save notification with tab count and "open your list" button, can be turned off. [CL]
- Duplicate rejection. [CL]
- Write retry when storage write can't be confirmed. [CL]
- Selective tab picker. [CL]
- Auto-sort rules: saved tabs filed into folders by rules, top-to-bottom, first match wins; included in backups. [CL]
- Toolbar click behaviour configurable, including "Don't save - just open the saved-tabs list". [CL]

### Saved-tabs page (main view)
- Header: product logo, three-way segmented switch SAVED TABS / STARRED / RECENTLY CLOSED, "Search tabs..." box, hamburger menu (import, export, theme). [O][D]
- Left sidebar: "Filter groups..." box, "ALL GROUPS" with count, list of folders/groups with counts. [O]
- Tag chips row (WORK, PERSONAL, RESEARCH, SHOPPING, READING), colour-coded, filter by tag. [O]
- Toolbar: COLLAPSE ALL, SORT, "..." more menu (Delete all saved tabs with backup first; bulk delete unnamed groups, undoable). [O][CL]
- Group card header: drag handle, collapse chevron, select checkbox, bold title (inline rename), "N TABS", date ("TODAY, 10:30", "YESTERDAY, 10:30", "SEP 26, 10:30"), inline "Add group note..." (multi-line, Shift+Enter newline, Enter saves). [O][CL]
- Group actions: RESTORE ALL, RESTORE AS NEW WINDOW, folder (move to folder), tag, download (export group), link (copy links), lock toggle, ADD WINDOW, REPLACE, DELETE. [O]
- Star on group (Starred view). [D]
- Tab rows: drag handle, checkbox, favicon, title; star on hover/when starred; click opens; middle/ctrl-click restore. [O][CL]
- Multi-select groups/tabs with an action bar: batch restore, delete, Move (to new group optionally named and filed into a folder, or to existing group; undoable), copy as "Title - URL" / "URL only" / "Markdown". [CL]
- Sort: groups by title, date, tab count; tabs by title or URL; "Manual" restores drag order. Non-destructive. [CL]
- Undo toast after deletes and restores, plus Undo in toolbar with history. [D][CL]
- Footer bar: "TOTAL: 5 SAVED GROUPS · 27 TABS", help, info, settings buttons. [O]
- Memory saved estimate; scroll-to-top button; sticky header that hides on scroll; virtualized list. [CL]
- Drop an export file anywhere on the page to merge it in. [D]

### Folders
- Folders and nested folders (since 3.0). [D][CL]
- Selecting a folder in the sidebar shows its groups; the first folder is selected on load. [U]
- No way to rename folders. [U][R "Can't label folders...?"]
- No way to drag/reorder folders. [U]
- Moving groups into folders is via the folder button / Move dialog, or drag. Drag-to-folder breaks (see below). [CL][U]

### Drag and drop
- Reorder tabs and groups by drag handle (since 3.1), bigger handles (3.2), stutter fix (3.17). [CL]
- **Bug [U]: after clicking to show any folder other than the initially loaded (first) one, drag handles on tab groups and on individual tab items disappear, so groups cannot be dragged to folders and tabs cannot be dragged.**

### Starred and Recently Closed views
- Starred view collects starred groups and tabs across all groups. [D][O]
- Recently Closed: history of tabs closed in the browser, separate from saved groups; retention 1-365 days (default 30); date filters Today / Yesterday / Last 7 Days / Last 30 Days; sidebar to jump to a day. [D]

### Search
- Instant search on title, URL, domain with highlighted matches; group stays visible if any tab matches; "×" clears. [D]
- Omnibox keyword "tt". [D]
- Settings page has its own case/accent-insensitive search. [CL]

### Side panel
- Ctrl/Cmd+Shift+2 opens a narrow side panel: header with logo and buttons (select mode, open full page, help, close), search box, tag chips, group cards with collapse chevron, title, count badge, tab rows with checkbox, favicon, title, star. Supports Move and bulk delete; keyboard accessible. [O][D][CL]

### Import / export
- Export JSON; import JSON with Merge or Replace (Replace takes a backup first); paste-or-upload modal; drop file on page. [D][CL]
- Import sources: The reference extension's JSON export, OneTab text, Session Buddy JSON, Tab Session Manager JSON. [D]
- Per-group export as bookmarks HTML, Markdown, CSV, URL list. [CL]

### Backup and safety
- Storage: chrome.storage.local + unlimitedStorage. [D]
- "Sync safety net" (default on): recent groups mirrored into chrome.storage.sync (100 KB) and restored after reinstall. [CL]
- Bookmark mirror into a bookmarks folder named after the product, one-way. [D]
- Scheduled backups to Downloads (daily/weekly), optional downloads permission. [D]
- Automatic local snapshots, snapshot before updates, crash-protection snapshot of open tabs every 5 minutes, backup health warning, storage usage display. [CL][D]

### Statistics
- 30-day activity chart, weekly heatmap, domain analytics, RAM saved; gamification (XP, 10 levels, 19 achievements, streaks). [D][CL]

### Settings
- In-app settings with sticky section sidebar and search. Known settings: include tab groups; after-save and after-restore behaviour (stay / open list; restore in background); remove from list after restore; show changelog after updates (off); startup page; recently-closed retention; automatic backups; bookmark mirror; sync safety net; toolbar click mode; language (55); density Compact / Comfortable / Spacious; style Bold / Minimal; reduce motion; show site icons; save notification toggle; auto-sort rules; analytics opt-out. [CL]
- Keyboard Shortcuts section listing shortcuts and linking to the browser's shortcut manager. [CL]

### Onboarding
- Welcome page with four quick steps; the last saves open tabs once as a demo. [D]

## User flows
```mermaid
flowchart LR
  A[Click toolbar / Ctrl+Shift+1] --> B[Unpinned, ungrouped tabs saved into new dated group]
  B --> C[Tabs closed]
  C --> D{Background save?}
  D -- no --> E[Saved-tabs page opens/focuses]
  D -- yes --> F[Notification with count + open list]
  E --> G[Click tab: opens, removed unless locked/kept]
  E --> H[RESTORE ALL / AS NEW WINDOW]
```
- Organize: select folder in sidebar -> groups shown -> drag group onto folder (broken after switching folder) or use folder button.
- Recover: Undo toast after delete; Recently Closed view; backups.

## Architecture / data model (inferred)
- MV3, no host permissions, no content scripts. Permissions: storage, unlimitedStorage, tabs, tabGroups, activeTab, sidePanel, contextMenus, alarms, notifications, favicon, offscreen (clipboard), clipboardWrite, bookmarks; optional downloads. **documented**
- Data in chrome.storage.local; mirror subset in chrome.storage.sync. **documented**
- Anonymous analytics on by default. **documented**

## Known gaps and open questions
- No folders screenshot was available: sidebar folder tree look is inferred from first-hand use and the groups list in screenshots.
- Whether a new-tab override exists is unclear (FAQ hints at it, permissions don't confirm).
- 3.21-3.25 changes are undocumented; possible features we can't see.
- Gamification details (which 19 achievements) unknown; we design our own.
