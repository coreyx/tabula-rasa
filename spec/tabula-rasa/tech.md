---
status: approved
---

# Tabula Rasa Tech Stack

## Summary
A Manifest V3 Chrome extension written in TypeScript, built with Vite, UI in React 19 with dnd-kit for drag and drop, data kept in `chrome.storage.local` behind a small typed store module, tested with Vitest (unit + jsdom component tests against a fake `chrome` API) and a Playwright suite that loads the unpacked build in real Chromium. No backend, no telemetry, no network calls by default.

## Decisions

### Extension platform
**Choice:** Chrome Manifest V3 (service worker background, extension pages for the dashboard, popup and options).
**Why:** MV2 is gone from the Chrome Web Store; MV3 is the only option for REQ-1..REQ-14. All features (saving tabs, tab groups, context menus, commands, new-tab override) are available in MV3. Target browser: Chrome only. Other Chromium browsers may work but are not tested or supported.
**Alternatives considered:** WebExtension polyfill for other browsers. Out of scope: only Chrome is supported.

### Language
**Choice:** TypeScript (strict), `typescript@6`.
**Why:** An extension is browser JavaScript, and nothing here is performance-critical enough for Rust/WASM to pay off. Strict types matter for the data model (REQ-2, REQ-10 import/export).
**Alternatives considered:** TypeScript 7 (the native Go compiler) is the newest release, but `typescript-eslint`/editor tooling compatibility is still settling; 6.x is the safe choice and upgrading later is a version bump.

### Build
**Choice:** Vite 8 with multiple HTML entries (dashboard, popup, options) plus the service worker as an ES-module entry; a tiny script copies `manifest.json` and icons into `dist/`.
**Why:** Fast builds, first-class TS/React, outputs plain files Chrome can load unpacked. No plugin framework needed for four entries.
**Alternatives considered:** WXT or Plasmo (extension frameworks). They add conventions, auto-reload and cross-browser builds but also a large dependency surface and magic; for an open-source project that others should read easily, plain Vite is simpler. CRXJS's Vite plugin has had long maintenance gaps.

### UI framework
**Choice:** React 19.
**Why:** Mature, widely understood by contributors, and the best-maintained accessible drag-and-drop library (dnd-kit) targets it. The dashboard is a moderately complex interactive tree (folders, groups, tabs, inline rename, search filtering, multi-select) where a component model pays off.
**Alternatives considered:** Svelte 5 or Preact (smaller bundles). Bundle size matters little for a locally loaded extension page; DnD library quality matters more (see next).

### Drag and drop
**Choice:** `@dnd-kit/core` + `@dnd-kit/sortable` (MIT).
**Why:** The top-priority fix is that tab groups must *always* be draggable into folders. dnd-kit uses pointer and keyboard sensors instead of the native HTML5 drag API, so drag handles are ordinary always-rendered buttons (no hover-only handles, no `draggable` attribute quirks inside scroll containers), supports nested/multiple containers (groups between folders, tabs between groups), auto-scroll, a drag overlay, and full keyboard dragging with screen-reader announcements (REQ-13).
**Alternatives considered:** Native HTML5 DnD (what most tab managers use; flaky across scroll containers and with hover-revealed handles). SortableJS (good, but imperative and fights React's rendering). `pragmatic-drag-and-drop` (Atlassian; native-DnD based, so the same root fragility).
**Health:** dnd-kit core 6.3.x is stable and widely used; release cadence has slowed. Isolated behind our own `dnd/` components so a swap is contained.

### Storage
**Choice:** `chrome.storage.local` with the `unlimitedStorage` permission, wrapped by a typed `Store` module. One key per saved group (`g:<id>`) plus a `core` key (schema version, folders, tags) and separate keys for settings, history, undo and snapshots. Every mutation is an immutable state transition; the store diffs old and new state and writes only the changed keys in one `set()` call.
**Why:** Accessible from the service worker and every extension page, survives restarts, fires `storage.onChanged` so every open dashboard tab stays in sync live (REQ-2, REQ-11). Saved sessions with thousands of tabs fit easily (each tab is ~200 bytes).
**Alternatives considered:** IndexedDB (better for very large datasets and partial writes, but no change events across contexts and more code). `chrome.storage.sync` for the main data (8 KB/item, 100 KB total quota: far too small). Per-group keys keep each write small even with 20k tabs (REQ-26). Revisit IndexedDB only if profiling shows a problem.

### Backup and sync
**Choice:** Local automatic snapshots (rolling, in storage) plus manual JSON / pipe-text export and import. Optional cross-device sync via a user-chosen file is out of scope for v1 (see requirements).
**Why:** Data loss is the most common complaint about this category of extension; local snapshots fix that without any server or account.

### Testing
**Choice:** Vitest 5 (+ `@vitest/coverage-v8`), jsdom 31 and Testing Library for components, a hand-written in-memory fake of the `chrome.*` APIs we use; Playwright for end-to-end runs against the real unpacked build.
**Why:** Fast, TS-native, same config as Vite. The fake keeps store and service-worker logic testable without a browser. Real-Chromium e2e is the only way to verify `tabs`/`tabGroups` behavior and drag handles end to end.
**Note:** Playwright cannot download browsers in the cloud sandbox this was built in, so the e2e suite is written to run on a local machine or in CI.

### CI
**Choice:** One workflow in `.github/workflows/ci.yml`: typecheck, lint, string catalogue check, unit tests with coverage, build and the zip artifact, plus the Playwright e2e suite in the official Playwright container.
**Why:** GitHub Actions runs it from that folder, and Forgejo Actions reads `.github/workflows` whenever there is no `.forgejo/workflows`, so the same file runs on GitHub and on a self-hosted Forgejo runner. Jobs use `runs-on: ubuntu-latest`, so the Forgejo runner needs that label.
**Alternatives considered:** a separate `.forgejo/workflows` copy (two files to keep in step).

### Rendering large lists
**Choice:** CSS `content-visibility: auto` with `contain-intrinsic-size` on group cards and collapsed-by-default rendering of very large groups, instead of a JS virtualization library.
**Why:** REQ-26 needs 20k tabs to stay responsive, and REQ-4 needs drag and drop to work everywhere. JS virtualizers unmount off-screen rows, which is exactly the kind of thing that breaks drag handles and drop targets; `content-visibility` skips layout and paint for off-screen cards while keeping them mounted.
**Alternatives considered:** `@tanstack/react-virtual` (works with dnd-kit only with careful overlay handling; held in reserve if the benchmark misses budget).

### Linting/formatting
**Choice:** TypeScript `tsc --noEmit` as the type gate, ESLint with `typescript-eslint` and the React Hooks rules for linting, Prettier for formatting.

## Constraints & risks
- **Chrome-only APIs**: `chrome.tabGroups`, `chrome.sidePanel` and the `favicon` permission are used freely, since Chrome is the only target.
- **Whole-document writes**: simple and atomic, but every change rewrites the document. Mitigated by a debounced write queue; documented threshold to move to IndexedDB.
- **dnd-kit maintenance pace**: stable but slow-moving. Contained behind our components.
- **No real-browser tests in the build sandbox**: e2e must run on a local machine or in CI.
- **License**: project is MIT (all runtime dependencies are MIT).
