# Walkthrough: Apply the saved theme before the first paint

Refreshing a Tabula Rasa page in dark mode no longer shows a light frame first. A small script in each page's head applies the saved theme, style, density and motion settings from a synchronous copy before anything paints, and the React side keeps that copy in step and starts from it.

## What Was Implemented

### 1. Early appearance
- **`public/theme-init.js`** (new): a classic script that reads the `tr.appearance` copy from `localStorage`, accepts only valid values, resolves Match my system and reduced motion through `matchMedia`, and sets `data-theme`, `data-style`, `data-density` and `data-motion` on `<html>`. With no copy, a corrupt one or unreadable storage it uses the defaults, so the theme follows the system. It's a file because the content security policy blocks inline scripts.
- **`src/pages/dashboard.html`, `sidepanel.html`, `popup.html`, `welcome.html`**: load the script at the top of `<head>`, before the stylesheets and the app's module script, so it runs while the head is parsed.
- **`scripts/postbuild.mjs`, `eslint.config.js`**: the build check now requires `dist/theme-init.js` and fails if a built page doesn't load it; scripts in `public/` are linted as browser scripts.

### 2. Settings in the page
- **`src/ui/hooks.ts`**: `useApplyAppearance` writes the four appearance settings to `localStorage` each time it applies them. The settings cache starts from that copy (`readAppearanceCopy`), so the first render keeps the saved look while `loadSettings()` is still reading `chrome.storage`. `chrome.storage.local` stays the source of truth.

## Verification & Test Results

### Automated Tests
- **`test/theme-init.test.ts`** (17 tests): the script's result for saved Dark and Light against the other system theme, Match my system on light and dark systems, no copy on a dark system, a corrupt copy and unknown values, unreadable storage, Minimal style, Compact density and each reduce motion choice; each page loads the script before anything that styles it; applying settings writes the copy, the script applies what was written, and a fresh settings cache starts from it: **Passed**.
- **`e2e/theme-refresh.spec.ts`** (4 tests, real Chromium in CI): records the page background on every animation frame of a reload of the dashboard and the side panel, with Dark saved on a light system and with Match my system on a dark system and no saved copy: **Passed** on main (GitHub Actions run 47291527410).
- The same browser test was run in CI against the code before the fix (the approved plan plus the test only): all four tests **Failed**, each recording three to five light frames before the switch to dark, so the test catches the reported flash.

### Regression Testing
- Full unit suite: 40 files, 450 tests **Passed**; typecheck, lint, coverage thresholds, string catalogue check and build **Passed**.
- CI build and e2e jobs on main **Passed**, including the existing accessibility, keyboard, library, narrow panel and 20,000-tab performance tests (19 browser tests in all).

## Manual Verification
1. Load the built extension unpacked and set the theme to Dark in Settings.
2. Refresh the dashboard several times, then the side panel: no light frame should appear.
3. Set the theme to Match my system, switch the operating system to dark mode, and refresh again: still no light frame.
4. Switch the theme to Light and refresh: the page opens light with no dark frame.
5. Set the style to Minimal and the density to Compact, then refresh: the page opens with them, with no jump.

## Follow-ups
- The first page opened after installing, or after the extension's site data is cleared, has no copy yet and follows the system theme until settings load, so with Dark chosen on a light system that one load can still flash. Every later load is correct.
- Vite logs a notice during the build that it can't bundle `theme-init.js` without `type="module"`. That's expected: the script must stay classic so it runs before the first paint, and Vite copies it from `public/` unchanged.
