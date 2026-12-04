# Walkthrough: Resizable folder pane

The dashboard's folder pane can now be resized by dragging its right edge or from the keyboard, and the width is
kept across sessions. The handle uses the existing sidebar width setting, so it and the number in Settings always
agree.

## What Was Implemented

### 1. Width rules
- **`src/ui/dashboard/sidebarWidth.ts`**: pure helpers for the pane's width: the 180 to 600px range (taken from the
  setting), the half-window cap, clamping and rounding, and the keyboard steps (16px, 64px with Shift, Home and End).
- **`src/core/settings.ts`**: exports `SIDEBAR_WIDTH_RANGE`, so the setting and the handle share one range.

### 2. Drag handle
- **`src/ui/dashboard/SidebarResizer.tsx`**: a focusable vertical separator named "Resize folder pane", with its
  current, smallest and largest width for screen readers. A drag writes the width straight into the grid's
  `--sidebar-w` variable and saves the setting once on release, so a large library isn't re-rendered on every
  pointer move. A double-click resets to 280px. The component takes the width and a save callback as props, which
  keeps it testable without the whole library context.
- **`src/ui/dashboard/Dashboard.tsx`**: renders the handle right after the folder pane.
- **`public/_locales/en/messages.json`**: the handle's name and tooltip.

### 3. Styles
- **`src/ui/styles/app.css`**: the pane's column is `clamp(180px, var(--sidebar-w), 50vw)`, with and without the
  live tabs panel. The handle straddles the pane's border without taking layout space, shows a resize cursor, and
  shows a 2px line in the primary colour on hover, on keyboard focus and while dragging. Text selection is off
  during a drag.

## Verification & Test Results

### Automated Tests
- Unit tests for the width rules (7 tests): **Passed**.
- Unit tests for the handle (8 tests): ARIA values, the half-window cap, keyboard steps, other keys left alone,
  double-click reset, a pointer drag that saves once, stopping at both ends, and no save for a plain click or another
  mouse button: **Passed**.
- Browser test `e2e/resize-folder-pane.spec.ts` in real Chromium in CI (5 tests): dragging resizes the pane and the
  width survives a reload and shows in Settings; drags stop at 180 and 600px; the keyboard steps and the
  double-click reset; a narrow window caps the pane at half its width and the saved width comes back; axe finds no
  serious problems with the handle focused: **Passed**.
- The first CI run failed the narrow-window test at a 700px window: the page scrolled sideways. A probe showed the
  cause is the dashboard toolbar, which is 727px wide at that size whatever the folder pane does, and that nothing
  scrolls at 800px. The test now checks the cap at 800px (pane 400px), where both the cap and the no-sideways-scroll
  check are meaningful. The plan's step said 700px.

### Regression Testing
- Full unit suite with coverage (483 tests), typecheck, lint, string catalogue check and build: **Passed**.
- Full CI browser suite after rebasing on the folder heading rename work (33 tests), including the accessibility,
  keyboard, narrow side panel and save menu tests: **Passed**. The 20,000-tab performance test missed its CI budget
  of 1000ms by 2ms and 51ms on the first try and its retry, then passed at 982ms on a re-run of the failed job. Its
  first-card time across recent CI runs without this change ranges from about 600 to 970ms, so CI's budget is close
  to the runners' normal spread.

## Manual Verification
1. Load the built extension unpacked and open the dashboard.
2. Hover the folder pane's right edge: the cursor becomes a resize cursor and a line appears. Drag right and left:
   the pane follows the pointer and stops at 180px and 600px.
3. Reload the dashboard: the width is kept. Open Settings: "Sidebar width in pixels" shows the same number.
4. Double-click the edge: the pane returns to 280px.
5. Press Tab until the edge shows a focus ring, then use Left, Right, Shift with the arrows, Home and End.
6. Make the window narrow: the pane shrinks to half the window. Widen it again: the saved width comes back.
7. Turn on the live tabs panel and repeat step 2: all three columns stay usable.

## Follow-ups
- The 20,000-tab first-render check runs close to its CI budget on shared runners. Worth watching; if it keeps
  failing, measuring it locally against the 500ms budget would show whether anything regressed.
- At windows narrower than about 730px the dashboard toolbar is wider than the window, so the page scrolls sideways.
  This was there before this change and is worth its own fix.
