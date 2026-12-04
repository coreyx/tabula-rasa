---
status: approved
---

# Resizable folder pane

Let the folder pane on the dashboard be resized by dragging its right edge, or from the keyboard, and keep the chosen width across sessions. The width is the existing `sidebarWidth` setting, so the drag handle and the number in Settings always agree.

**Related documents**

- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!IMPORTANT]
> The pane's width stays within the existing setting's range, 180 to 600px. On a narrow window it also never takes more than half the window, so the saved groups always keep at least half the width. That cap only changes what is shown: the saved width comes back when the window is wide again.

> [!NOTE]
> How it works:
> - A thin handle sits on the pane's right edge. The pointer turns into a resize cursor over it, and a line highlights while hovering or dragging.
> - Dragging resizes the pane live. The width is saved once, when the drag ends, so a drag doesn't write to storage on every move.
> - Double-clicking the handle puts the pane back to its default width, 280px.
> - From the keyboard, Tab reaches the handle. Left and Right arrows change the width by 16px (64px with Shift), Home goes to the narrowest and End to the widest allowed. Each key press is saved.
> - Screen readers hear it as "Resize folder pane", a separator with its current, smallest and largest width in pixels.
> - The width is shared by every dashboard tab and follows the Settings number, as that setting already does.

> [!NOTE]
> The side panel has no folder pane (it uses a folder picker), so this change is for the dashboard only. The Settings label "Sidebar width in pixels" stays as it is.

## Open Questions

None at this time. The step sizes and the half-window cap are judgment calls that are easy to tune.

## Proposed Changes

### Width rules

#### [NEW] `src/ui/dashboard/sidebarWidth.ts`

- [x] **TASK-1:** Add the pure width helpers, with unit tests in `src/ui/dashboard/__tests__/sidebarWidth.test.ts`.
  - Constants `SIDEBAR_MIN = 180`, `SIDEBAR_MAX = 600` and `SIDEBAR_DEFAULT = 280`, taken from the setting's range and default in `src/core/settings.ts` (export `SIDEBAR_WIDTH_RANGE` there instead of repeating the numbers).
  - `sidebarMaxFor(viewportWidth)`: the largest width shown, `max(SIDEBAR_MIN, min(SIDEBAR_MAX, floor(viewportWidth / 2)))`.
  - `clampSidebarWidth(width, viewportWidth)`: rounds and clamps to `[SIDEBAR_MIN, sidebarMaxFor(viewportWidth)]`.
  - `sidebarKeyStep(key, shiftKey, width, viewportWidth)`: returns the new width for ArrowLeft, ArrowRight, Home and End, or `null` for any other key.
  - Tests cover the clamp at both ends, the half-window cap including a window narrower than 360px, rounding, and every key with and without Shift.

### Drag handle

#### [NEW] `src/ui/dashboard/SidebarResizer.tsx`

- [x] **TASK-2:** Add the `SidebarResizer` component, with tests in `src/ui/dashboard/__tests__/SidebarResizer.test.tsx`.
  - Renders `<div role="separator" aria-orientation="vertical" aria-label="Resize folder pane" aria-valuemin aria-valuemax aria-valuenow tabIndex={0} className="sidebar-resizer">`, with the title "Drag to resize. Double-click to reset."
  - Pointer drag: on `pointerdown` (primary button only) it captures the pointer, adds `resizing` to the `.app` element, and on each `pointermove` sets `--sidebar-w` on `.app` to `clampSidebarWidth(clientX - sidebarLeft)` without a React re-render. On `pointerup` or `pointercancel` it removes `resizing` and calls `setSettings({ sidebarWidth })` once, only if the width changed.
  - `dblclick` sets `sidebarWidth` back to `SIDEBAR_DEFAULT`.
  - `keydown` uses `sidebarKeyStep`, calls `preventDefault` and saves the new width.
  - `aria-valuemax` and the shown width follow the window: it listens to `resize` and uses `sidebarMaxFor(window.innerWidth)`.
  - Tests cover the ARIA values, keyboard steps, double-click reset and a pointer drag (pointer capture stubbed in jsdom), and that a drag saves once.
  - New strings go through `t()` and into `public/_locales/en/messages.json` with `npm run i18n`.

#### [MODIFY] `src/ui/dashboard/Dashboard.tsx`

- [ ] **TASK-3:** Render `<SidebarResizer />` right after `<Sidebar />` in the library layout.

#### [MODIFY] `src/ui/styles/app.css`

- [ ] **TASK-4:** Style the handle and cap the pane on narrow windows.
  - Both grid templates use `clamp(180px, var(--sidebar-w, 280px), 50vw)` for the first column, so a narrow window shows at most half its width as pane.
  - `.sidebar-resizer`: `grid-area: side; justify-self: end; width: 8px; margin-right: -4px; z-index: 2; cursor: col-resize; touch-action: none;`, so it straddles the pane's border without taking layout space.
  - A 2px line in `var(--primary)` shows on `:hover`, `:focus-visible` and while `.app.resizing`, with the usual focus ring for the keyboard.
  - `.app.resizing`: `cursor: col-resize; user-select: none;` so text isn't selected during a drag.

### Regression test

#### [NEW] `e2e/resize-folder-pane.spec.ts`

- [ ] **TASK-5:** Browser test of the handle on the real dashboard, run in the existing CI e2e job.
  - At 1280 by 800: the separator reads 280; dragging it 100px to the right makes the pane 380px wide (within 2px) and the separator reads 380.
  - After a reload the pane is still 380px wide, and Settings shows 380.
  - Keyboard: two Left arrows give 348, Shift+Right gives 412, Home gives 180, End gives 600.
  - Double-click gives 280.
  - Dragging past either end stops at 180 and 600.
  - At a 700px wide window, with 600 saved, the pane is 350px wide, the saved groups area is at least 350px, and the page has no horizontal scroll. Back at 1280 the pane is 600px again.
  - Runs an axe check on the dashboard with the handle focused, like the existing accessibility tests.

## Verification Plan

### Automated Tests

The project tests with Vitest and Playwright rather than scratch scripts, so the checks live with the existing ones:

1. Unit tests for the width helpers and the component (TASK-1, TASK-2).
2. The browser test above in real Chromium against the built extension (TASK-5).
3. The full unit suite, typecheck, lint, string catalogue check and build, and the CI e2e job, including the existing accessibility and keyboard tests.

### Manual Verification

1. Load the built extension unpacked and open the dashboard.
2. Hover the pane's right edge: the cursor becomes a resize cursor and a line appears. Drag right and left: the pane follows the pointer and stops at 180px and 600px.
3. Reload the dashboard: the width is kept. Open Settings: the sidebar width shows the same number.
4. Double-click the edge: the pane returns to its default width.
5. Press Tab until the handle is focused (a focus ring shows on the edge), then use Left, Right, Shift+arrows, Home and End.
6. Make the window narrow: the pane shrinks to half the window. Widen it again: the saved width comes back.
7. Turn on the live tabs panel and repeat step 2: all three columns stay usable.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The handle reuses the existing primary colour and focus ring.
