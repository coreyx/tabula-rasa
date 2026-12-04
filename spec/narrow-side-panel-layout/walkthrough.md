# Walkthrough: Group cards reflow in a narrow side panel

Group card headers now adapt to the card's own width. As a card narrows, its star, lock and delete buttons move into the More menu, then Restore drops its visible label, so the title, tab count, date and folder stay readable and nothing covers them. A browser test at narrow widths guards it.

## What Was Implemented

### 1. Group card header

- **`src/ui/styles/app.css`**: `.group-card` is a size container. Under 480px wide, the inline star (unless the group is starred), lock and delete buttons are hidden; all three are in the More menu with their shortcuts. Under 360px, Restore's label is visually hidden but still names the button for screen readers. Each meta item stays on one line with an ellipsis, so a long folder path shortens instead of spilling. Wide cards are unchanged.
- **`src/ui/library/GroupCard.tsx`**: the three lesser action buttons carry `act-star`, `act-lock` and `act-delete` classes, so the styles don't depend on button order.

### 2. Tests

- **`src/ui/__tests__/groupactions.test.tsx`** (unit): every card's header has the three action classes, and the More menu offers star, lock and delete.
- **`e2e/narrow-panel.spec.ts`** (browser): the side panel at 280, 320 and 360px, in the bold light and minimal dark looks, with a long title in a nested folder with tags, a starred and locked group, and a plain one. It fails if any header control covers painted title or meta text, a meta item spills out of its column, the title column drops under 48px, a control overlaps another, or anything scrolls sideways. A dashboard check at 1280px confirms wide cards keep every inline action.

## Verification & Test Results

### Automated Tests

- Unit suite (`npm test`): 433 tests in 39 files, **Passed**.
- Typecheck and lint: **Passed**.
- CI on GitHub (build and browser tests in Chromium): 15 of 15 browser tests **Passed**, including the 7 new ones.
- The first CI run failed on a test mistake, not the layout: tab rows have their own More buttons, so the lookup matched three buttons. The test now looks inside the group header only, and passed.
- With the style fix reverted, the new browser test **failed** at every width, reporting a 0px title column, every meta item spilling out of its column, and Restore covering the date and folder text. That is the reported bug, so the test guards it.

### Regression Testing

- All existing browser tests (accessibility in both themes, keyboard flows, drag and drop, search, 20,000-tab performance) passed in the same CI run.

## Manual Verification

1. Load `dist/` unpacked in Chrome, save a window of tabs and open the side panel.
2. Drag the panel's edge to its narrowest width. Title, tab count, date and folder are readable, with Restore and More beside the title and nothing overlapping.
3. Widen the panel slowly. Restore's label returns past about 378px, and star, lock and delete return past about 500px.
4. Star a group through More at narrow width: its filled star appears in the header.
5. Open the dashboard at normal width: cards look as before.

## Follow-ups

- No sandbox browser was available while building this, so the browser checks ran only in CI. A look at the real side panel on Windows is still worthwhile.
