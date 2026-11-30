# Competitor Findings: two other tab savers (killer features to absorb)

Research date: 2026-11-30. Two other extensions were reviewed besides the reference extension. These docs call them:
- **the list-style saver**: a popular, long-established tab saver that turns a window's tabs into a plain list.
- **the new-tab manager**: a small new-tab bookmark and collections manager.

Classification: store listings, official sites and READMEs are **documented**; user reviews are third-party.

## Legal constraints
- **The new-tab manager is CC BY-NC-ND 4.0**: ideas only, never code or assets.
- **The list-style saver's name is a registered trademark**, and a fork was taken down for using it. Never use any competitor's name in the product name or branding. Other apps may be named only to describe import and export compatibility ("Import from OneTab"), never in comparisons or marketing.
- The reference extension itself is closed source: we clone behavior and UX, not code or assets.

## The list-style saver (about 2M users, 3.8 stars)
- Toolbar click converts all tabs in the window into a list; restore one or all; pinned state remembered; Ctrl/Cmd/Shift-click restore keeps the entry.
- Options: "Restore all" opens in a new window unless the list is the only tab (default) / always new window / always current; pinned tabs sent or not; open on browser startup or not; restore removes from list or keeps; allow duplicates or silently reject.
- Group menu: Restore all, Delete all, Share as web page, Name this tab group, Lock this tab group (restore never removes), Star this tab group.
- Context menu: Display the list, Send all / only this / all except this / left / right, Exclude [site], with Ctrl/Shift multi-select support.
- v2 (Mar 2026): folders; drag a tab to blank space to create a group; drag group onto group merges; multi-select ticks; Quick list column (also in popup); stars; task checkbox; notes.
- `/` focuses search; an omnibox keyword; a keyboard shortcut opens it.
- Optional E2E-encrypted sync behind sign-in; otherwise uninstall deletes data.

## Pipe text format (the list-style saver's export)
- One tab per line `URL | Title` (space-pipe-space); a blank line separates groups; group names, stars, locks, folders are NOT in the export.
- Import accepts bare URLs one per line.
- Parser pitfalls: split on the FIRST ` | ` only (titles can contain it); accept lines without ` | `; normalize CRLF; collapse runs of blank lines; report skipped invalid lines.

## The new-tab manager (under 1,000 users, 4.7 stars)
- New-tab override dashboard of collections in Spaces; side panel of live open tabs and Chrome tab groups, drag live tabs into collections; reopen a collection as a native tab group.
- Sort: name A-Z/Z-A, last modified, custom drag order. Tags.
- Ctrl/Cmd+K command palette; operators `#collection`, `@tag`, `%everything`, `a|b`.
- Sync to user-owned storage (GitHub repo, Google Drive, local/cloud folder), manual; "Sync Time Machine" restore points; scheduled JSON backups to Downloads.
- Canvas view, Zen mode, wallpapers, custom CSS (niche).

## What users complain about (category-wide)
Data loss dominates: updates of the list-style saver wiping all tabs (Firefox add-on 1-star reviews, Mar-Aug 2026), other session managers losing years of data after an update, and a paywall followed by account deletion. Also: forced pinned tab, no control over deletion, no visible excluded-site list, no way to hide context menu items, exports that drop folders/stars.

## Ranked features to absorb (recommended)
1. Automatic versioned local snapshots + snapshot before every migration + restore screen (+ optional scheduled JSON backups to Downloads).
2. Sync/backup to user-owned storage with no server (deferred to a later release; v1 ships local snapshots + file backup).
3. Lossless JSON export plus pipe-text import/export (and Markdown/HTML copy).
4. Live open-tabs / tab-groups panel on the dashboard; drag a live tab or whole Chrome tab group into a folder; restore a saved group as a native Chrome tab group with title and color.
5. Lock group; modifier-click restore keeps entry; "restore removes it" and "where restore opens" settings.
6. Ctrl/Cmd+K command palette with operators, `/` to focus search.
7. Capture rules: duplicates policy, pinned-tab policy, editable excluded-sites list, option to hide context menu items.
8. Share a group without a server: copy links as Markdown/text/pipe text, save as standalone HTML page.
Runners-up: notes on groups/tabs, merge groups by drag, drag a tab to empty space to create a group.
