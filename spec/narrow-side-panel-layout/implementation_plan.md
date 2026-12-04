---
status: approved
---

# Group cards reflow in a narrow side panel

Make each group card's header adapt to the card's own width, so the title, tab count, date and folder stay readable and no action button covers them when the side panel is resized narrow. The fix is CSS only, driven by a container query on the card, with a browser test at narrow widths to guard it.

**Related documents**

- [Investigation findings](../../investigations/narrow-side-panel-layout/findings.md)
- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!IMPORTANT]
> On narrow cards (under 480px wide), the inline star, lock and delete buttons are hidden. All three stay in the card's More menu and keep their keyboard shortcuts (S, L, Delete). A starred group still shows its filled star, and a locked group still shows the lock after its title. This applies wherever a card is that narrow: the side panel, and the dashboard in a very narrow window. It follows requirement 3.0.4, which moves lesser actions into the overflow menu rather than wrapping them.

> [!IMPORTANT]
> On very narrow cards (under 360px wide), Restore shows its icon only. Its name stays available to screen readers and in its tooltip. In practice that's a side panel narrower than about 378px.

> [!NOTE]
> Wide cards, including every card in the dashboard at normal window sizes, look exactly as they do today. Acceptance criterion 3.2 (no wrapped action row at 1280px) is unaffected.

## Open Questions

None at this time. The two widths above are judgment calls from the measured sizes in the findings; they're easy to tune.

## Proposed Changes

### Group card styles

#### [MODIFY] `src/ui/styles/app.css`

- [x] **TASK-1:** Make the group card header respond to the card's width.
  - Add `container-type: inline-size` to `.group-card`, so its own width drives the rules below in every surface.
  - `@container (max-width: 479px)`: hide `.group-actions` icon buttons for star, lock and delete (`display: none`), except a star button with `.on`, so a starred group keeps its filled star. The More button and Restore stay. Mark the three buttons in `GroupCard.tsx` with classes (`act-star`, `act-lock`, `act-delete`) so the rules don't depend on button order.
  - `@container (max-width: 359px)`: hide Restore's text label visually with the same clip technique as `.sr-only`, so the button keeps its accessible name, and tighten its padding to an icon-sized button.
  - `.group-meta > *`: `min-width: 0; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`, so the count, date and folder link each stay on one line and a long folder path shortens instead of painting past the column.

#### [MODIFY] `src/ui/library/GroupCard.tsx`

- [x] **TASK-2:** Add the `act-star`, `act-lock` and `act-delete` class names to the three inline action buttons. No behaviour change; the unit tests for the card stay green.

### Regression test

#### [NEW] `e2e/narrow-panel.spec.ts`

- [x] **TASK-3:** Browser test of the side panel at narrow widths.
  - Seeds a library with a long-titled group in a nested folder with two tags, a starred and locked group, and a plain group.
  - Opens `sidepanel.html` in a page sized 280, 320 and 360px wide, in the light and dark themes.
  - For every group card, checks that no visible control in the header overlaps any text in the title column, that every meta item ends inside the title column, that the title column is at least 48px wide, and that the card has no horizontal overflow.
  - Checks that the page itself has no horizontal scroll, and that Restore, More and a starred group's star are still visible and named.

## Verification Plan

### Automated Tests

The project already runs Playwright against the built extension in real Chromium, so the regression test lives in `e2e/` with the other browser tests rather than in a scratch script; layout can't be checked without a real browser. It verifies:

1. No header control overlaps title or meta text at 280, 320 and 360px.
2. Meta items stay inside their column, and the title keeps a usable width.
3. No horizontal scroll in the panel or inside a card.
4. Restore, More and a starred group's star stay visible with accessible names.

Also run the existing unit suite, typecheck, lint, string catalogue check and build, and confirm the CI workflow's e2e job passes, including the existing accessibility checks.

### Manual Verification

1. Load the built extension unpacked, save a window of tabs and open the side panel.
2. Drag the panel's edge to its narrowest width. The title, tab count, date and folder should be readable, with Restore and More beside the title and nothing overlapping.
3. Widen the panel slowly. Restore's label returns past about 378px, and star, lock and delete return past about 500px.
4. Star a group at narrow width through More: its filled star appears in the header.
5. Open the dashboard at normal width: cards look the same as before.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, so there is nothing to apply. The change reuses the existing tokens and button styles.
