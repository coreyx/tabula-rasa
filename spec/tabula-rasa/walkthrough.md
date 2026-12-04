# Walkthrough: Tabula Rasa

Tabula Rasa 0.1.0 is a Chrome (Manifest V3) tab manager that saves open tabs into groups inside nested folders, with
drag handles that keep working in every view, folder renaming and arranging, search, undo, import and export, and
backups. All fourteen tasks in [tasks.md](./tasks.md) are done.

## What Was Implemented

### 1. Core library (`src/core`)
- **model.ts, ops.ts, store.ts**: the data model, pure operations and a store with undo/redo by key diff, stored as
  `core` plus one `g:<id>` key per group. `normalizeEditedUrl` checks links typed into the tab editor.
- **search.ts, sort.ts**: accent-insensitive search with `"phrases"`, `-exclusions`, `a|b`, `#folder`, `@tag` and
  `is:` flags; group and tab sorting. Date labels reuse their formatters so large lists render faster.
- **io/**: import (Tabula Rasa JSON, TheTab JSON, OneTab text, Session Buddy, Tab Session Manager, Toby, link lists)
  and export (JSON, OneTab text, Markdown, CSV, bookmarks HTML, link list, shareable HTML).
- **restore.ts, history.ts, snapshots.ts, safetynet.ts, stats.ts, rules.ts, settings.ts**: restoring, recently
  closed, snapshots, the sync safety net, statistics, auto-sort rules and settings.

### 2. Background (`src/background`)
- Service worker for saving, context menus, commands, the `tr` omnibox keyword, history, scheduled backups, the
  bookmarks mirror and crash recovery.

### 3. Drag and drop (`src/ui/dnd`)
- **DndProvider.tsx**: one drag context for the page; every folder, group and tab always renders an enabled handle.
  The drop indicator now also carries a projected depth for folders.
- **resolve.ts**: the pure drop table. `projectFolder` turns the horizontal drag offset into a nesting depth (one level
  per 14 px indent), clamped to what the gap in the tree allows; dropping inside a folder's own subfolder is refused.

### 4. Dashboard, side panel and views (`src/ui`)
- Library (sidebar tree, group list, group cards, tab rows), dashboard, side panel, popup, welcome page and the
  Recently closed, Statistics, Backups, Settings, Import and export, and What's new views.
- **components/Checkbox.tsx, Button.tsx**: shared controls used throughout.
- **dashboard/FileDrop.tsx, views/pendingImport.ts**: dropping a file anywhere on the dashboard opens Import and export
  with the file previewed.
- **library/GroupList.tsx**: the first screen renders about 400 tabs; more load as the list scrolls.
- Group cards and tab rows no longer carry `aria-selected` (not valid on those elements); their checkboxes carry
  selection.

### 5. Tooling and quality
- **eslint.config.js, scripts/eslint/no-literal-ui-text.mjs**: ESLint, plus a rule that rejects hard-coded UI text in
  JSX so every string stays in the message catalogue.
- **vite.config.ts**: coverage thresholds (70% lines overall; 90% for `src/core` and `src/background`).
- **e2e/**: Playwright specs for drag handles, dragging, renaming, search, keyboard-only flows, axe in both themes and
  the 20,000-tab budgets, run against the built extension.
- **scripts/bench-fixture.mjs**: writes a 20,000-tab backup for trying performance by hand.
- **.github/workflows/ci.yml**: lint, catalogue check, coverage, build and end-to-end jobs, on GitHub Actions or a Forgejo runner.

### 6. Release
- Version 0.1.0 in `package.json` and `manifest.json`, `CHANGELOG.md`, `RELEASE_NOTES.md`, README install and build
  steps, and `tabula-rasa-0.1.0.zip` built by `npm run zip`.

## Verification & Test Results

### Automated Tests
Ran the full suite with coverage (`npm run coverage`) after the last change, plus the other checks:
- Type check (`tsc --noEmit`): **Passed**
- ESLint, including the catalogue rule: **Passed**
- Message catalogue matches the code (`npm run i18n:check`): **Passed**
- 431 unit and component tests in 38 files, with coverage thresholds met: **Passed**. They include keyboard-only core
  flows, axe on every dashboard view (contrast excluded, since jsdom has no layout), folder depth projection, the drag
  handle regression under folder switching, search and every sort order, and whole-dashboard file drop.
- Production build and zip (24 files, valid archive with `manifest.json` at its root): **Passed**
- End-to-end suite (`npm run e2e`) in Chromium on Windows, Node 22: **Passed**, all 8 specs. This covers colour
  contrast in both themes and the 20,000-tab budgets; the first run measured 429 ms to the first card and 43 ms per
  search. The cloud build environment can't download Playwright's browser, so the suite ran on a local machine.
  Its first run failed 4 specs on three real bugs, fixed in follow-up commits (see "Fixed after the first browser run").

### Fixed after the first browser run
- Muted text on the selection tint fell just under 4.5:1 in both themes; selected and active rows now draw it in the
  secondary text colour. A token contrast test guards the pairs, since jsdom can't measure contrast.
- The `/` shortcut focused search on a timer, so keys typed straight after it were lost. It now focuses at once.
- Saving or cancelling an inline rename with Enter or Esc dropped focus to the page. Focus now returns to the row or
  card that held the editor.

### Regression Testing
The whole suite ran after each task (TASK-1, 7, 8, 9, 11, 13, 14), each committed only once type check, lint,
coverage, build and catalogue check passed. One earlier commit (TASK-8) had slipped through with a type error in a test;
it was fixed in the next commit and checks have since been chained so a failure stops the commit.

The jsdom 20,000-tab dashboard test is a coarse guard only: jsdom with React's development build took about 1.2 s for
the first render and about 1.2 s for a search on this machine, far slower than Chromium, so it checks for
order-of-magnitude regressions and the real budgets are left to the end-to-end run.

## Manual Verification
1. Unzip `tabula-rasa-0.1.0.zip`, open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and pick
   the unzipped folder.
2. Open a few tabs and press Ctrl+Shift+1 (Cmd+Shift+1 on a Mac). The dashboard opens with a new group.
3. Click a folder other than the first, then drag a group by its handle onto another folder. Confirm handles are still
   there after switching folders, after typing in Search and after changing the sort.
4. Drag a folder below another folder, moving the pointer right by about one indent before releasing: it nests.
   Drag it back while moving left: it un-nests. The blue drop line indents to show where it will land.
5. Rename a folder by double-clicking it, and again with F2.
6. Drag a OneTab text export or a Tabula Rasa JSON backup from your desktop onto the dashboard: Import and export
   opens with the file previewed; choose Merge.
7. Optional: run `node scripts/bench-fixture.mjs`, import `bench-20k.json` with Replace in a test profile, and check
   that the dashboard opens and searches without noticeable delay.
8. Run `npm run e2e` locally (after `npx playwright install chromium`) or confirm the CI e2e job passes.

## Follow-ups
- First end-to-end run, especially the contrast checks and the timing budgets on real hardware.
- The optional `block-unapproved-implementation.sh` hook from the spec workflow wasn't added.
- Translations beyond English, and sync to your own storage, are listed as open questions in requirements.md.
