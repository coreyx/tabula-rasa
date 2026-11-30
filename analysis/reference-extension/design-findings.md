# Design Findings: Reference extension

## Inputs used
Screenshots viewed directly: dark hero (1600x1000), light saved-tabs (1600x1000), side panel (420x900), AMO preview "Auto-organized by date". No interactive access. Images are the reference extension's and are not copied into this repo.

## Visual language (observed)
- **Style**: "bold / neo-brutalist": 2px solid borders on every control and card, square corners (no radius), no shadows, heavy uppercase labels with letter-spacing.
- **Typography**: geometric/grotesque sans, bold. Logo wordmark heavy condensed caps. Buttons and segmented controls: uppercase, ~11-12px, bold, tracked. Group titles ~17px bold. Tab titles ~13px semibold. Meta text ("6 TABS · TODAY, 10:30") uppercase grey.
- **Colour (light)**: page #f6f8fb-ish, cards white, borders slate grey (#6b7280-ish 2px), primary blue #1a73e8-ish fills with white text, danger red outline (#dc2626) for DELETE, footer bar solid primary blue with white uppercase text.
- **Colour (dark)**: page near-black navy (#0f141c), cards same with lighter border (#3b4252-ish), primary is a light periwinkle (#8ab4f8-ish) with dark text, active sidebar item filled primary.
- **Tag chips**: tiny uppercase pills, pastel fills per tag (blue, green, purple, orange, teal), square corners.
- **Layout**: header (logo left, segmented view switch centre, search + menu right), thin primary rule under header; left sidebar ~200px (filter box, ALL GROUPS row highlighted, list with right-aligned counts); main column of group cards; sticky footer bar with totals and icon buttons.
- **Group card**: header row (drag dots, chevron box, checkbox, title, meta, note placeholder), action row of buttons (two primary filled, icon-only square buttons, outline buttons), then DELETE on a second line (wraps). Tab rows separated by 1px rules, fixed row height ~44px, drag dots and checkbox at left, star at right.
- **Active/locked state**: lock icon button filled primary when locked; the card gets a primary left border accent when selected/focused.
- **Side panel**: compressed card headers (uppercase truncated title + count badge filled primary), vertical guide line indenting tab rows.

## Design issues (to fix)
- Action row wraps: DELETE sits alone on a second line, making cards tall; reviewers complain about low density and large spacing.
- Drag handle is faint grey dots; it disappears after switching folders (first-hand use).
- No folder rename, no folder reorder (first-hand use).
- Sidebar text gets tiny when zooming (review).
- Hover animations can't be disabled except via reduce motion (review).
