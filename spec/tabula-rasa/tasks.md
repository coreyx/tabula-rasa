---
status: approved
---

# Implementation Tasks: Tabula Rasa

This document defines the implementation plan as a numbered checklist. Each task is linked to one or more acceptance criteria from [`requirements.md`](./requirements.md).

## Task List

- [x] **TASK-1: Project scaffold and build**
  - **Associated Acceptance Criteria**: infrastructure; `28.1`
  - **Concrete Steps**:
    1. package.json, tsconfig, Vite multi-entry build (dashboard, sidepanel, popup, welcome, service worker), manifest.json with permissions per design, icons, `_locales/en`.
    2. Vitest config with jsdom, coverage thresholds; fake `chrome` API in `test/chrome-fake.ts`.
    3. CI workflow in `.github/workflows` for GitHub and Forgejo (typecheck, test, build, zip). README, LICENSE (MIT), CHANGELOG.

- [x] **TASK-2: Core model, ops and store**
  - **Associated Acceptance Criteria**: `2.1`, `2.2`, `2.3`, `2.4`, `14.1`, `14.2`, `14.3`
  - **Concrete Steps**:
    1. `core/model.ts` types, ids, fractional order helpers, validation, migrations.
    2. `core/ops/*` pure operations for folders, groups, tabs, tags (incl. cycle check, merge, auto-remove empty groups).
    3. `core/store.ts`: load, subscribe, apply with key diff, write retry, undo/redo persisted, onChanged sync.
    4. Unit tests to >= 90% line coverage for core.

- [x] **TASK-3: Search, sort, settings, rules, stats core**
  - **Associated Acceptance Criteria**: `10.1`, `10.2`, `11.1`, `19.1`, `21.1`, `22.1`
  - **Concrete Steps**:
    1. `core/search.ts` with operators and accent folding; `core/sort.ts`.
    2. `core/settings.ts` defaults and schema; `core/rules.ts`; `core/stats.ts` + achievements.
    3. Unit tests.

- [x] **TASK-4: Import / export**
  - **Associated Acceptance Criteria**: `15.1`, `15.2`, `15.3`
  - **Concrete Steps**:
    1. Parsers: Tabula Rasa JSON, TheTab JSON export (best effort), OneTab text, Session Buddy, Tab Session Manager, Toby, URL list; format auto-detect; skipped-line counting.
    2. Exporters: JSON, OneTab text, Markdown, CSV, bookmarks HTML, URL list, share HTML.
    3. Fixture-based tests.

- [x] **TASK-5: Service worker**
  - **Associated Acceptance Criteria**: `1.1`-`1.8`, `10.4`, `13.1`, `13.2`, `16.1`, `16.3`, `16.4`, `16.5`, `23.1`
  - **Concrete Steps**:
    1. `save.ts` tab selection modes, eligibility, duplicates, exclusions, rules, confirmed write then close, notification.
    2. Context menus, commands, action click modes, omnibox `tr`.
    3. Recently closed history with session tab cache; retention purge alarm.
    4. Snapshots, safety net, bookmark mirror, scheduled file backups, crash protection.
    5. onInstalled welcome / what's new. Tests with the chrome fake.

- [x] **TASK-6: Restore**
  - **Associated Acceptance Criteria**: `7.1`, `8.1`, `8.2`, `8.3`, `6.3`
  - **Concrete Steps**:
    1. `core/restore.ts`: windows/tabs creation, pinned, native tab groups, background, skip failures, remove-after-restore respecting locks and modifiers.
    2. Tests with the chrome fake.

- [x] **TASK-7: UI foundation**
  - **Associated Acceptance Criteria**: `3.1`, `3.3`, `3.4`, `24.1`, `24.2`, `25.2`
  - **Concrete Steps**:
    1. Theme tokens (Bold/Minimal, light/dark, density, reduce motion), base components (Button, IconButton, Menu, ContextMenu, InlineEdit, Toast, Dialog, Checkbox).
    2. App shell: header, view switch, search, main menu, sidebar, tag chips, toolbar, footer, hash routing.
    3. Store hooks (`useLibrary`, `useSettings`), selection model, keybindings, i18n helper.

- [x] **TASK-8: Library views and editing**
  - **Associated Acceptance Criteria**: `5.1`-`5.5`, `6.1`, `6.2`, `6.4`, `7.2`, `7.3`, `9.1`-`9.3`, `12.1`, `18.1`, `18.2`, `27.1`-`27.3`
  - **Concrete Steps**:
    1. FolderTree (create, rename 4 ways, color, collapse, delete with keep/delete, move menu).
    2. GroupCard (inline title, note, meta, single-row actions + overflow, tags, star, lock), TabRow (open/modifier, star, delete, edit, menu).
    3. Selection + ActionBar bulk actions; MovePicker with inline folder creation; Starred view; tags manager.

- [x] **TASK-9: Drag and drop**
  - **Associated Acceptance Criteria**: `4.1`-`4.7`, `17.2`, `20.2`
  - **Concrete Steps**:
    1. DndProvider, DragHandle, custom collision, drag overlay, auto-scroll, keyboard sensor and announcements.
    2. Sortable folder tree with depth projection and cycle refusal; sortable groups; sortable tabs across groups; merge zone; new-group zone; multi-select drag.
    3. Regression test: handles present and functional after switching folders, under search and sort.

- [x] **TASK-10: Search UI, command palette, sort UI**
  - **Associated Acceptance Criteria**: `10.1`-`10.3`, `11.1`
  - **Concrete Steps**: SearchBox with highlight and count, sidebar filter, CommandPalette (Ctrl/Cmd+K), `/` focus, Sort menu.

- [x] **TASK-11: Recently Closed, Stats, Backups, Settings, Import/Export UI**
  - **Associated Acceptance Criteria**: `13.3`, `15.4`, `16.2`, `21.1`, `22.1`, `22.2`
  - **Concrete Steps**: views for each; settings sections incl. excluded sites, rules editor, shortcuts; import dialog with merge/replace and file drop overlay.

- [x] **TASK-12: Live tabs panel, side panel, popup, welcome**
  - **Associated Acceptance Criteria**: `17.1`, `17.3`, `20.1`, `20.2`, `23.1`
  - **Concrete Steps**: LivePanel (windows, tabs, native groups, live updates, draggable); sidepanel.html; popup.html; welcome.html.

- [x] **TASK-13: Quality pass**
  - **Associated Acceptance Criteria**: `25.1`, `25.2`, `26.1`, `29.1`
  - **Concrete Steps**: keyboard-only flow tests, accessibility checks, 20k-tab benchmark fixture, string catalogue check, Playwright e2e suite for the real unpacked build (runs on a local machine or in CI).

- [x] **TASK-14: Release prep**
  - **Associated Acceptance Criteria**: infrastructure
  - **Concrete Steps**: version 0.1.0, CHANGELOG, RELEASE_NOTES, zip build, load-unpacked instructions.
