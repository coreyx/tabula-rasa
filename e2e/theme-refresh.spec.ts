/**
 * Refreshing a page in dark mode paints no light frame, in real Chromium. An init script records the page
 * background on every animation frame from the start of the document, so a light frame before the
 * settings load fails the test.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

// The default (Bold) style's --bg tokens in src/ui/styles/theme.css.
const LIGHT_BG = '#f4f4f0';
const DARK_BG = '#0e0e10';

declare global {
  interface Window {
    __bgFrames?: string[];
    __stopFrames?: boolean;
  }
}

/** Opens an extension page that records the computed --bg of <html> on every frame of every load. */
async function openRecorded(context: BrowserContext, extensionId: string, path: string, colorScheme: 'light' | 'dark') {
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme });
  await page.addInitScript(() => {
    const frames: string[] = [];
    window.__bgFrames = frames;
    const tick = () => {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
      // Empty until the stylesheet has loaded, and nothing paints before then.
      if (bg) frames.push(bg);
      if (!window.__stopFrames) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`chrome-extension://${extensionId}/${path}`);
  await rendered(page);
  return page;
}

/** Waits until the app has rendered with its saved settings applied, plus a few frames. */
async function rendered(page: Page, theme?: 'dark') {
  await page.waitForFunction(
    (t) =>
      !!document.querySelector('#root > *') &&
      (!t || document.documentElement.dataset.theme === t) &&
      document.readyState === 'complete',
    theme,
  );
  // Settings arrive after the first render; give a late theme switch time to show up in the record.
  await page.waitForTimeout(500);
}

/** Saves settings through the extension's own storage, keeping the rest of storage empty. */
async function saveSettings(page: Page, settings: Record<string, unknown>) {
  await page.evaluate(async (s) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ settings: s });
  }, settings);
}

/** Reloads the page and returns the background of every frame painted during the reload. */
async function framesOfReload(page: Page) {
  await page.reload();
  await rendered(page, 'dark');
  return page.evaluate(() => {
    window.__stopFrames = true;
    return window.__bgFrames ?? [];
  });
}

for (const path of ['dashboard.html', 'sidepanel.html']) {
  test.describe(path, () => {
    test('a refresh with Dark saved paints no light frame on a light system', async ({ context, extensionId }) => {
      const page = await openRecorded(context, extensionId, path, 'light');
      await saveSettings(page, { theme: 'dark' });
      // The first load after the change applies it, as switching the theme in Settings would.
      await page.reload();
      await rendered(page, 'dark');

      const frames = await framesOfReload(page);
      expect(frames.length).toBeGreaterThan(0);
      expect(
        frames.filter((bg) => bg === LIGHT_BG),
        'light frames painted during the refresh',
      ).toEqual([]);
      expect(new Set(frames)).toEqual(new Set([DARK_BG]));
      await page.close();
    });

    test('a refresh with Match my system on a dark system paints no light frame', async ({ context, extensionId }) => {
      const page = await openRecorded(context, extensionId, path, 'dark');
      await saveSettings(page, { theme: 'system' });
      // Let the settings change reach the page before removing the copy, so it isn't written back.
      await page.waitForTimeout(300);
      // Also covers a page that has never saved a copy of its appearance.
      await page.evaluate(() => localStorage.clear());

      const frames = await framesOfReload(page);
      expect(frames.length).toBeGreaterThan(0);
      expect(
        frames.filter((bg) => bg === LIGHT_BG),
        'light frames painted during the refresh',
      ).toEqual([]);
      expect(new Set(frames)).toEqual(new Set([DARK_BG]));
      await page.close();
    });
  });
}
