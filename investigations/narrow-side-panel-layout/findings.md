# Findings: Group cards break in a narrow side panel

## Problem

When the side panel is dragged narrower with Chrome's resize handle, each group card's header stops working as a row:

- The group title shrinks to one or two characters before its ellipsis.
- The tab count, the separator dot, the date and time, and the folder link each stack on their own line, and their text spills sideways out of its column.
- The Restore button sits on top of that spilled text, so the date and folder text are partly hidden behind it.

It shows up already at the side panel's usual narrow widths (around 360 to 380px), not only at extreme sizes, and it gets worse as the panel narrows. Tab rows and the panel's toolbar are not affected.

## Investigation

- Read the group card markup (`src/ui/library/GroupCard.tsx`) and its styles (`src/ui/styles/app.css`), and the side panel overrides at the end of `app.css`.
- Measured the header's fixed-width parts from the CSS: drag handle, checkbox and chevron take about 90px with gaps; the action group (Restore with its text label, plus star, lock, more and delete at 28px each) takes about 220px and cannot shrink. In a 360px panel the header has about 320px of room, which leaves the title column about 10 to 30px.
- Checked for any narrow-width rule for the card: there is none. The only width rules are `@media (max-width: 900px)` for the dashboard toolbar and `@media (max-width: 720px)` in `views.css`, and media queries follow the window, not the panel or card width. The side panel's own overrides cover the toolbar, folder row, note indent and tab domain, but not the card header.
- Checked the requirements: 3.0.4 asks for a single row of group actions at default width, with lesser actions moving into the overflow menu rather than wrapping. Every inline action except Restore (star, lock, delete) is already in the card's More menu, so hiding them at narrow widths loses nothing.
- Browser check: no Chromium is available in this environment, so the diagnosis is from the CSS geometry above, which matches the reported screenshot point for point. The fix's regression test runs in real Chromium in CI.

## Root Cause(s)

1. **The action group never gives up space.** `.group-actions { flex: none; }` (`src/ui/styles/app.css:136`) keeps all five actions at full size, including Restore's text label, whatever the card width.
2. **The title column absorbs all the shrinking.** `.group-titles { flex: 1; min-width: 0; }` (`app.css:130`) lets it collapse to almost nothing, so the title ellipsizes after a character or two.
3. **Meta items overflow their column.** `.group-meta` wraps (`app.css:135`) but its items have no `min-width: 0`, ellipsis or nowrap, so each item's text (for example "Today 10:46 PM" or the folder name) is wider than the collapsed column and paints past its edge, under the Restore button.
4. **No width-aware rule for the card.** Nothing changes the header layout when the card is narrow (`app.css` has no container query or narrow rule for `.group-head`), and a window media query couldn't do it for the side panel anyway, because the panel's width isn't the window's width.

```mermaid
flowchart LR
  A[Panel narrowed] --> B[Card narrower]
  B --> C[Actions fixed at ~220px]
  C --> D[Title column squeezed to ~20px]
  D --> E[Title ellipsized after 1-2 characters]
  D --> F[Meta items stack and spill sideways]
  F --> G[Restore button paints over date and folder text]
```

## Recommended Fix

CSS only, driven by the card's own width through a container query on `.group-card`, so it applies in the side panel and in a narrow dashboard alike:

- Below a narrow card width, hide the inline star, lock and delete buttons, which are already in the More menu, keeping a starred group's filled star visible so its state still shows. This follows 3.0.4: lesser actions move to the overflow menu instead of wrapping.
- Below a narrower width, show Restore as an icon only, with its label kept for screen readers.
- Keep each meta item on one line with an ellipsis and `min-width: 0`, so long folder names shorten instead of spilling.
- Add a Playwright test that opens the side panel page at 280, 320 and 360px wide with a long title, a folder, tags and a starred, locked group, and checks that no control overlaps any title or meta text, nothing spills outside its card, the title keeps a usable width, and the page has no sideways scroll.
