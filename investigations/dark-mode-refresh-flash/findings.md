# Findings: Pages flash light mode on refresh in dark mode

## Problem

With the theme set to Dark, or to Match my system while the system is in dark mode, refreshing any Tabula Rasa page (dashboard, side panel, popup, welcome page) shows the light theme for a moment, then switches to dark. The page should stay dark from the first frame.

## Investigation

- Read the four page entry points (`src/pages/*.html`, `src/pages/*.tsx`), the shared bootstrap (`src/pages/boot.tsx`), the theme tokens (`src/ui/styles/theme.css`) and the code that applies appearance settings (`useApplyAppearance` and `useSettings` in `src/ui/hooks.ts`), and followed where settings are read from (`loadSettings` in `src/core/settings.ts`).
- Traced what the page looks like at each step from HTML parse to the final render, and when `data-theme` is first set on `<html>`.
- Browser check: no Chromium is available in this environment, so the order of events is traced from the code. The fix's regression test records the page background on every frame from the first one in real Chromium in CI.

## Root Cause(s)

1. **Nothing chooses a theme before the first paint.** The HTML pages carry no `data-theme` on `<html>`, and `theme.css` defines the light tokens on `:root` and the dark ones only under `:root[data-theme='dark']` (`src/ui/styles/theme.css:3-74`). The stylesheet has no `prefers-color-scheme` rule. So the first frame is always the light palette, whatever the setting or the system theme.
2. **The theme is only applied from a React effect, after async storage reads.** `data-theme` is set only in `useApplyAppearance`, inside `useEffect` (`src/ui/hooks.ts:56-75`). On the dashboard and side panel, React doesn't render at all until `store.load()` has read the whole library from `chrome.storage.local` (`src/pages/boot.tsx:14`, `src/core/store.ts:180-181`), so a bigger library means a longer flash. Effects then run after React commits, so the light frame can paint before the effect.
3. **The first render uses default settings, not the saved ones.** `settingsCache` starts as `DEFAULT_SETTINGS` (theme Match my system) and is replaced only when a second async read, `loadSettings()`, resolves (`src/ui/hooks.ts:17-30`). With Dark chosen and the system in light mode, the first applied theme is light, and dark arrives one more render later. With Match my system and a dark system, causes 1 and 2 alone are enough for the flash.

`chrome.storage` has no synchronous read, so no fix that waits for it can set the theme before the first paint.

```mermaid
sequenceDiagram
  participant P as Page
  participant S as chrome.storage
  participant R as React
  P->>P: Parse HTML and theme.css, no data-theme
  P->>P: First paint, light palette
  P->>S: store.load() reads the whole library
  S-->>P: Library
  P->>R: Render with default settings
  R->>P: Effect sets data-theme (system result)
  P->>S: loadSettings()
  S-->>P: Saved settings (Dark)
  R->>P: Effect sets data-theme=dark
```

The same path also sets `data-style` (Bold or Minimal), `data-density` and `data-motion`, so a Minimal or Compact choice also shows the default look for a moment on refresh.

## Recommended Fix

Apply the saved appearance before the first paint with a small classic script, loaded from the extension's own files (the page's content security policy blocks inline scripts) and placed in each page's `<head>`. It reads a copy of the appearance settings kept in `localStorage`, which can be read synchronously, and sets `data-theme`, `data-style`, `data-density` and `data-motion` on `<html>`; with no copy yet, it follows the system's colour scheme. `useApplyAppearance` writes that copy whenever it applies settings, and the settings cache starts from the copy so the first React render doesn't switch back to the defaults. A Playwright test that records the page background on every frame from the first one guards it, for an explicit Dark setting and for Match my system with a dark system.
