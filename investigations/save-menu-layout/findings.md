# Findings: Toolbar save menu buttons overlap

## Problem

With the toolbar click set to open the save menu ("Show a menu with save options"), pressing the Tabula Rasa toolbar button opens a popup that is far too narrow:

- The three save buttons (This tab, This window, All windows) are about 36px wide, so their labels break mid-word and spill past the button borders into each other.
- The header title wraps onto two lines and the search placeholder is cut short.
- The whole popup is about 150px wide instead of the 360px it is styled for.

## Investigation

- Read the popup markup (`src/ui/popup/Popup.tsx`) and its styles (`src/ui/styles/views.css`, "Popup" section). The three buttons sit in `.pp-grid`, a three-column grid with `minmax(0, 1fr)` columns, so each button gets a third of the popup's width and nothing stops a long word from overflowing it.
- The popup's width comes from `.v-popup { width: 360px; max-width: 100vw; }` (`views.css:1003`). No other rule sets the page width.
- Chrome sizes an action popup to its content, starting from a small window and growing it to the page's preferred width. While the window is small, `100vw` is small too, so `max-width: 100vw` caps the content at the small starting width and the popup never grows.
- Measured the real popup in Chromium in CI: a probe test set the toolbar click to the popup, opened it with `chrome.action.openPopup()`, and read the popup's window through `chrome.extension.getViews({ type: 'popup' })` from the dashboard.
  - As shipped: the popup window was 152px wide, `.v-popup` resolved `max-width` to 152px, and the three buttons were 36px wide with content 36, 42 and 46px wide, so two of the three labels overflowed.
  - After adding `.v-popup { max-width: none }` to the open popup, Chrome grew it to 360px, and each button was 105px wide with its label fitting.
- The same page opened in a 360px or 400px wide tab lays out correctly, which is why no existing test caught it: none of the browser tests open the real popup.

## Root Cause(s)

1. **`max-width: 100vw` on the popup's root** (`src/ui/styles/views.css:1005`). In an action popup the viewport is the popup window itself, which Chrome sizes from the content, so the rule feeds the popup's small starting size back into the content's width. The popup settles at about 150px instead of 360px.
2. **The button grid has no room to give.** At that width each of the three columns is about 36px, narrower than the words "window" and "windows" in the button font, so the labels overflow and overlap. This is a consequence of cause 1; at the intended 360px the labels fit.

```mermaid
flowchart LR
  A[Chrome opens a small popup window] --> B["max-width: 100vw = small width"]
  B --> C[Content reports a small preferred width]
  C --> D[Popup stays about 150px wide]
  D --> E[Each save button about 36px]
  E --> F[Labels break mid-word and overlap]
```

## Recommended Fix

- Drop `max-width: 100vw` from `.v-popup`, so the popup's content asks for its full 360px and Chrome sizes the window to match.
- Add a Playwright test that opens the real toolbar popup in two looks and checks the popup's width, that every save button's label fits inside its button, and that no two controls overlap. Run it in CI with the other browser tests.
