---
status: approved
---

# Apply the saved theme before the first paint

Refreshing a Tabula Rasa page in dark mode paints the light theme first, because the theme is only set from React after two async storage reads. This change sets the theme, style, density and motion attributes on `<html>` from a synchronous copy of the appearance settings before anything paints, and adds a browser test that checks every frame of a refresh is dark.

**Related documents**

- [Investigation findings](../../investigations/dark-mode-refresh-flash/findings.md)
- [Tabula Rasa requirements](../tabula-rasa/requirements.md)

## User Review Required

> [!IMPORTANT]
> Each page keeps a copy of the four appearance settings (theme, style, density, reduce motion) in the extension's own `localStorage`, under the key `tr.appearance`, because `chrome.storage` can't be read before the first paint. `chrome.storage.local` stays the only source of truth: the copy is rewritten every time settings are applied, and backups, imports and sync never read it.

> [!NOTE]
> The same early script applies Minimal style, Compact density and reduced motion, so those no longer flash the default look on refresh either. They had the same cause.

> [!NOTE]
> The very first page opened after installing, or after the extension's site data is cleared, has no copy yet. It then follows the system's colour scheme until settings load, so it can still flash once if the theme is set to Dark on a light system. Every later load is correct. The welcome page that opens on install writes the copy.

## Open Questions

None at this time.

## Proposed Changes

### Early appearance

#### [NEW] `public/theme-init.js`

- [x] **TASK-1:** Add a small classic (non-module) script that runs before the page paints.
  - Reads `localStorage['tr.appearance']` as JSON `{ theme, style, density, reduceMotion }`, accepting only the values `normalizeSettings` allows and falling back to the defaults (`system`, `bold`, `comfortable`, `system`) for anything missing or invalid. A read or parse error falls back to the defaults and never throws.
  - Resolves the theme the same way `useApplyAppearance` does: `dark`, or `system` with `matchMedia('(prefers-color-scheme: dark)')` matching, gives `dark`; anything else `light`. Resolves motion the same way.
  - Sets `data-theme`, `data-style`, `data-density` and `data-motion` on `document.documentElement`.
  - Plain ES2022 with no imports, so Vite copies it to `dist/theme-init.js` as is. It's a file rather than inline code because the extension's content security policy (`script-src 'self'`) blocks inline scripts.

#### [MODIFY] `src/pages/dashboard.html`, `src/pages/sidepanel.html`, `src/pages/popup.html`, `src/pages/welcome.html`

- [x] **TASK-2:** Load `<script src="theme-init.js"></script>` in each page's `<head>`, after the meta tags and before anything else, so it runs while the head is parsed and before the stylesheet Vite injects. No `type="module"` and no `defer`, because those run after parsing, which can be after the first paint.

#### [MODIFY] `scripts/postbuild.mjs`, `eslint.config.js`

- [x] **TASK-3:** Add `theme-init.js` to the files `postbuild.mjs` requires in `dist/`, and check that each built page's HTML references it. Give `public/**/*.js` browser globals in the ESLint config so the script is linted like the rest of the code.

### Settings in the page

#### [MODIFY] `src/ui/hooks.ts`

- [x] **TASK-4:** Keep the copy in step and start from it.
  - Export `APPEARANCE_KEY = 'tr.appearance'`. In `useApplyAppearance`'s `apply`, write `{ theme, style, density, reduceMotion }` to that key in `localStorage` (inside `try`/`catch`, since storage can be unavailable).
  - Start `settingsCache` from `DEFAULT_SETTINGS` merged with the valid fields of the copy (run through `normalizeSettings`), so the first React render applies the saved look instead of switching back to the defaults until `loadSettings()` resolves. `resetSettingsCache` keeps working for tests.

### Tests

#### [NEW] `test/theme-init.test.ts`

- [x] **TASK-5:** Unit tests in jsdom.
  - Runs `public/theme-init.js` against a stubbed `localStorage` and `matchMedia` and checks the attributes for: saved Dark on a light system; saved Match my system on a dark and on a light system; no copy on a dark system; invalid JSON and unknown values (defaults, no error); Minimal, Compact and reduced motion.
  - Checks that `useApplyAppearance` writes the copy, that the settings cache starts from a saved copy, and that `APPEARANCE_KEY` matches the key the script reads.
  - Checks that each of the four source HTML pages loads `theme-init.js` as a classic script in `<head>`, before any module script or stylesheet.

#### [NEW] `e2e/theme-refresh.spec.ts`

- [x] **TASK-6:** Browser regression test in real Chromium.
  - An init script records the computed `--bg` of `<html>` on every animation frame from the start of the document until the page has rendered.
  - Dark: saves `theme: 'dark'` with the system in light mode, loads the page once, then reloads it, and checks every recorded frame shows the dark background and none the light one. Runs for `dashboard.html` and `sidepanel.html`.
  - Match my system: saves `theme: 'system'`, emulates a dark system, clears the copy, and reloads, so the path with no copy is covered too. Same check, same two pages.
  - Fails against the code before this change, since its first frames are light.

## Verification Plan

### Automated Tests

The project already runs Playwright against the built extension in real Chromium, so the regression test lives in `e2e/` with the other browser tests rather than in a scratch script: when a page first paints can only be checked in a real browser. It verifies:

1. A refresh with Dark saved paints no light frame, on the dashboard and the side panel.
2. A refresh with Match my system on a dark system paints no light frame, including when no copy has been saved yet.

The unit tests cover the script's choices for every setting and the copy being written and read. Also run the existing unit suite, typecheck, lint, string catalogue check and build, and confirm the CI workflow's e2e job passes. The new browser test is also run once in CI against the code before the fix to confirm it fails there.

### Manual Verification

1. Load the built extension unpacked and set the theme to Dark in Settings.
2. Refresh the dashboard several times, then the side panel: no light frame should appear.
3. Set the theme to Match my system, switch the operating system to dark mode, and refresh again: still no light frame.
4. Switch the theme to Light and refresh: the page opens light with no dark frame.
5. Set the style to Minimal and the density to Compact, then refresh: the page opens with them, with no jump.

## Visual design application

No `design-system.md` or `art-bible.md` exists in this repository, and the change adds no new visuals: it applies the existing theme tokens earlier.
