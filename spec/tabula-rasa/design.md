---
status: approved
---

# Tabula Rasa Design

## Summary
A MV3 extension with one shared TypeScript core (data model, pure operations, store with diff-writes and undo, search, sort, import/export, stats) used by a service worker (saving, context menus, commands, omnibox, history, backups) and by React extension pages (dashboard, side panel, popup, welcome). All pages render the same `Library` components; drag and drop is one dnd-kit context per page whose handles are plain, always-mounted buttons, so no navigation state can remove them.

## Architecture
```mermaid
flowchart TB
  subgraph core[src/core - pure TS, unit tested]
    model[model.ts types + ids + fractional order]
    ops[ops/*.ts pure state transitions]
    store[store.ts Store: load, apply, diff-write, undo/redo, onChanged]
    search[search.ts query parser + matcher]
    sort[sort.ts]
    io[io/*.ts importers + exporters]
    stats[stats.ts]
    settings[settings.ts defaults + schema]
  end
  subgraph sw[src/background - service worker]
    save[save.ts tab selection + save + close]
    menus[menus.ts context menus]
    cmds[commands, action click, omnibox]
    hist[history.ts recently closed]
    bak[backups.ts snapshots, safety net, bookmark mirror, file backups, crash protection]
  end
  subgraph ui[src/ui - React]
    app[App shell: header, sidebar, toolbar, footer]
    lib[Library: FolderTree, GroupCard, TabRow]
    dnd[dnd/: DndProvider, Handle, collision, keyboard]
    views[views: Saved, Starred, RecentlyClosed, Stats, Settings, Backups]
    side[sidepanel.tsx]
    pop[popup.tsx]
    wel[welcome.tsx]
  end
  storage[(chrome.storage.local / sync / session)]
  core --> storage
  sw --> core
  ui --> core
  ui -- runtime.sendMessage --> sw
```
- Extension pages: `dashboard.html` (also hosts settings, stats, backups via hash routes `#/saved`, `#/starred`, `#/closed`, `#/stats`, `#/settings`, `#/backups`), `sidepanel.html`, `popup.html`, `welcome.html`.
- Pages mutate data directly through `Store` (same code as SW). Tab-touching actions (save, restore, add window, replace) are done in the page with `chrome.tabs`/`chrome.windows` directly; the SW only handles triggers that have no page (shortcut, menus, omnibox, alarms, events).

## Key design decisions
1. **Drag handles are unconditional.** The reference extension's bug (handles vanish after switching folders) is the kind of bug that comes from attaching drag behaviour imperatively to DOM nodes present at first load. Here, every `FolderRow`, `GroupCard` and `TabRow` renders a `<DragHandle>` button bound with dnd-kit `useSortable` listeners on every render; the visible list is derived from state (`selectedFolderId`, search, sort) and handles do not depend on it. A regression test renders the dashboard, switches folders several times and asserts every row has an enabled handle and can complete a keyboard drag. (REQ-4)
2. **One DndContext, typed drag data.** Active/over items carry `{type: 'folder'|'group'|'tab'|'liveTab'|'liveGroup', id}`. A custom collision strategy picks: sidebar folder rows (drop *into*) first via `pointerWithin`; then group-header merge zones; then sortable siblings via `closestCenter`. `onDragEnd` maps `(activeType, overType)` to one op in `ops/` (see table). Folder tree uses the flattened-tree pattern: nesting depth is projected from the horizontal drag offset, so folders can be reordered and nested/un-nested in one gesture. The projection starts from the level of the gap the folder is dropped in (the row above it), so a line between top-level folders means top level and a line in a sub-folder list means that list; a folder dropped back on its own spot keeps its level. (REQ-4, REQ-5)
3. **Fractional ordering.** Siblings carry an `order: number`; inserting between a and b uses `(a+b)/2`, with occasional renormalization. Moving one item writes one item. (REQ-2, REQ-26)
4. **Generic undo by key diff.** `Store.apply(label, fn)` runs a pure `fn(state) => state`, diffs the touched storage keys, writes them, and pushes `{label, before: {key: value|null}, after: {...}}` on the undo stack (persisted, capped at 50 entries / 5 MB). Undo writes `before`, redo writes `after`. Every op is undoable for free, which lets the UI skip confirmations. (REQ-14, REQ-27)
5. **Sorting and filtering are views, not mutations.** Sort/search produce a derived list; manual `order` is untouched. Dragging to reorder while a non-manual sort is active switches the sort to Manual first (with a toast) so the drop lands where the user sees it. Dragging into folders/groups works under any sort/filter. (REQ-4.0.5, REQ-11)
6. **No confirmation dialogs** except Delete all and Import-Replace (both irreversible beyond undo cap; both take a snapshot first). (REQ-14.0.3)
7. **Rename everywhere via one `InlineEdit` component**: activated by double-click, F2, Enter on focus, menu "Rename", or immediately after create. (REQ-5.0.2, REQ-27)
8. **Group action row**: primary actions (Restore all, Restore as window) + icon buttons; lower-frequency actions (Add window, Replace, Export, Copy links, Delete) in a `...` menu and the context menu, so the row never wraps. (REQ-3.0.4)
9. **Recently closed** uses a tab cache in `chrome.storage.session` (survives SW restarts) updated on `tabs.onCreated/onUpdated`; `tabs.onRemoved` writes history unless the tab id is in the `savingTabIds` session set. (REQ-13)
10. **Privacy**: no host permissions; favicons via the `favicon` permission's `chrome-extension://<id>/_favicon/?pageUrl=` endpoint (local cache, no network). (REQ-28)

### Drop mapping
| Active | Over | Op |
|---|---|---|
| tab(s) | tab in same/other group | `moveTabs(ids, groupId, index)` |
| tab(s) | group header | `moveTabs(ids, groupId, end)` |
| tab(s) | folder row | `createGroupFromTabs(ids, folderId)` |
| tab(s) | new-group zone | `createGroupFromTabs(ids, currentFolder)` |
| group(s) | group (sortable) | `moveGroups(ids, folderId, index)` |
| group(s) | group merge zone | `mergeGroups(target, ids)` |
| group(s) | folder row | `moveGroups(ids, folderId, end)` |
| folder | folder (sortable, projected depth) | `moveFolder(id, parentId, index)` (cycle check) |
| liveTab / liveGroup | any of the above targets | `saveLiveTabs(...)` then same placement |

## Data model
```mermaid
erDiagram
  FOLDER ||--o{ FOLDER : contains
  FOLDER ||--o{ GROUP : contains
  GROUP ||--|{ TAB : contains
  GROUP }o--o{ TAG : tagged
```
```ts
type Id = string; // nanoid-style, 12 chars
interface Folder { id; name; parentId: Id | null; order: number; color?: string; collapsed?: boolean; createdAt: number }
interface Tag { id; name; color: string; order: number }
interface SavedTab { id; url; title; favIconUrl?; pinned?: boolean; starred?: boolean;
                     nativeGroup?: { key: string; title: string; color: chrome.tabGroups.ColorEnum } }
interface Group { id; title: string; folderId: Id | null; order: number; createdAt; updatedAt;
                  note?: string; starred?: boolean; locked?: boolean; collapsed?: boolean;
                  tagIds: Id[]; tabs: SavedTab[] }  // tab order = array order
interface LibraryState { version: number; folders: Record<Id, Folder>; tags: Record<Id, Tag>; groups: Record<Id, Group> }
```
Storage keys: `core` → `{version, folders, tags, deletedDefaultTags}`; `g:<id>` → `Group`; `settings`; `history` → `ClosedEntry[]`; `undo` → `{past, future}`; `snap:<ts>` → snapshot JSON; `activity` → per-day counters for stats; `rules` → `AutoSortRule[]`. Session: `tabCache`, `savingTabIds`.

## Interfaces
- `Store`: `load()`, `getState()`, `subscribe(cb)`, `apply(label, fn): Promise<void>`, `undo()`, `redo()`, `canUndo/canRedo`, `replaceAll(state, label)`.
- `ops/`: `createFolder, renameFolder, moveFolder, deleteFolder, setFolderColor, toggleFolderCollapsed, createGroup, renameGroup, setGroupNote, toggleStar, toggleLock, setGroupTags, deleteGroups, moveGroups, mergeGroups, moveTabs, createGroupFromTabs, deleteTabs, updateTab, addTabsToGroup, replaceGroupTabs, createTag, renameTag, recolorTag, deleteTag` — all `(state, ...args) => state`, never mutate input.
- `save.ts`: `selectTabs(mode, context) => chrome.tabs.Tab[]`, `saveTabs(tabs, opts) => groupIds` (applies rules, duplicates, exclusions; closes tabs after a confirmed write).
- `restore.ts`: `restoreTabs(tabs, {where, background, nativeGroups})`.
- `io/`: `parseImport(text|json) => {format, state|groups, skipped}`, `exportJson(state)`, `toPipeText(groups)`, `toMarkdown`, `toCsv`, `toBookmarksHtml`, `toUrlList`, `toShareHtml`.
- `search.ts`: `parseQuery(q) => Query`, `matchGroup(group, query, ctx) => {matches: boolean, tabIds: Set}`.
- Messages page→SW: `{type:'save', mode}`, `{type:'openDashboard'}`; SW→page none (pages react to storage changes).

## Error handling & edge cases
- Storage write failure: `apply` rejects; UI shows an error toast; save does not close tabs (REQ-1.0.8). Writes retried 3 times with backoff.
- Corrupt data on load: validate with type guards; on failure keep raw data under `corrupt:<ts>`, show a recovery screen listing snapshots (REQ-2.0.5).
- Privileged URLs (chrome://, file:// without access) on restore: skipped and kept (REQ-8.0.4). Saving such tabs is allowed (they are just URLs).
- Folder cycles refused (REQ-4.0.9). Deleting a folder: choose keep (reparent) or delete contents.
- Two pages editing simultaneously: last write wins per key; in-memory state is refreshed from `storage.onChanged` before each `apply`.
- Empty group after moving its last tab out: removed automatically (undoable as part of the same op) unless locked.
- Import invalid lines: skipped and counted (REQ-15.0.5). Titles containing " | " split on first separator.
- Sync storage quota: safety net trims to most recent groups that fit in 90 KB.

## Traceability
| Requirement | Design |
|---|---|
| REQ-1 | background/save.ts, menus.ts, commands; settings (exclusions, duplicates, click mode); rules |
| REQ-2 | core/model.ts, store.ts (keys, migrations, validation, onChanged) |
| REQ-3 | ui App shell, GroupCard action row, density CSS vars |
| REQ-4 | ui/dnd (decision 1, 2, drop mapping), ops move/merge |
| REQ-5 | FolderTree, InlineEdit, ops folder*, delete dialog |
| REQ-6, REQ-7 | GroupCard, TabRow, ContextMenu, restore.ts |
| REQ-8 | restore.ts + settings |
| REQ-9 | selection store (ui/selection.ts), ActionBar |
| REQ-10 | search.ts, SearchBox, CommandPalette, background omnibox |
| REQ-11 | sort.ts, decision 5 |
| REQ-12 | views/Starred |
| REQ-13 | background/history.ts, views/RecentlyClosed |
| REQ-14 | store undo (decision 4), UndoToast, keybindings |
| REQ-15 | core/io, ImportDialog, file drop overlay |
| REQ-16 | background/backups.ts, views/Backups |
| REQ-17 | sidepanel.tsx, popup.tsx |
| REQ-18 | ops tag*, TagChips, TagPicker |
| REQ-19 | core/rules.ts, settings Rules editor |
| REQ-20 | ui/LivePanel + dnd liveTab/liveGroup |
| REQ-21 | core/stats.ts, views/Stats |
| REQ-22 | core/settings.ts, views/Settings |
| REQ-23 | welcome.tsx, runtime.onInstalled |
| REQ-24 | styles/theme.css tokens, Bold/Minimal, reduce motion |
| REQ-25 | dnd keyboard sensor, keybindings.ts, ShortcutsOverlay, ARIA |
| REQ-26 | per-group keys, content-visibility, benchmark test |
| REQ-27 | InlineEdit, ContextMenu, MovePicker, no-confirm policy |
| REQ-28 | manifest, favicon endpoint |
| REQ-29 | _locales/en/messages.json + t() helper |
