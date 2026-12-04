/**
 * The folder pane's resize handle in real Chromium: dragging and the keyboard resize the pane within 180 to
 * 600px, the width survives a reload and matches Settings, a double-click resets it, and a narrow window caps the
 * pane at half its width without losing the saved width.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, seed, test } from './fixtures';
import { benchLibrary } from './bench';

const handle = (page: Page) => page.getByRole('separator', { name: 'Resize folder pane' });
const pane = (page: Page) => page.getByRole('navigation', { name: 'Folders' });

async function paneWidth(page: Page): Promise<number> {
  const box = await pane(page).boundingBox();
  if (!box) throw new Error('folder pane not visible');
  return box.width;
}

async function savedWidth(page: Page): Promise<number | undefined> {
  return page.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    return (settings as { sidebarWidth?: number } | undefined)?.sidebarWidth;
  });
}

/** Drags the handle by dx pixels with the mouse, in small steps like a person would. */
async function dragBy(page: Page, dx: number) {
  const box = await handle(page).boundingBox();
  if (!box) throw new Error('resize handle not visible');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 8 });
  await page.mouse.up();
}

test.beforeEach(async ({ dashboard: page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, benchLibrary(6, 3));
});

test('dragging the handle resizes the folder pane and keeps the width', async ({ dashboard: page, extensionId }) => {
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '280');
  expect(Math.abs((await paneWidth(page)) - 280)).toBeLessThanOrEqual(2);

  await dragBy(page, 100);
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '380');
  expect(Math.abs((await paneWidth(page)) - 380)).toBeLessThanOrEqual(2);
  await expect.poll(() => savedWidth(page)).toBe(380);

  await page.reload();
  await pane(page).waitFor();
  expect(Math.abs((await paneWidth(page)) - 380)).toBeLessThanOrEqual(2);
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '380');

  await page.goto(`chrome-extension://${extensionId}/dashboard.html#/settings`);
  await expect(page.getByLabel('Sidebar width in pixels')).toHaveValue('380');
});

test('a drag stops at the narrowest and widest widths', async ({ dashboard: page }) => {
  await dragBy(page, -400);
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '180');
  expect(Math.abs((await paneWidth(page)) - 180)).toBeLessThanOrEqual(2);
  await dragBy(page, 800);
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '600');
  expect(Math.abs((await paneWidth(page)) - 600)).toBeLessThanOrEqual(2);
  await expect.poll(() => savedWidth(page)).toBe(600);
});

test('the keyboard resizes the pane and a double-click resets it', async ({ dashboard: page }) => {
  await handle(page).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '248');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '312');
  expect(Math.abs((await paneWidth(page)) - 312)).toBeLessThanOrEqual(2);
  await page.keyboard.press('Home');
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '180');
  await page.keyboard.press('End');
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '600');
  await expect.poll(() => savedWidth(page)).toBe(600);

  await handle(page).dblclick();
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '280');
  expect(Math.abs((await paneWidth(page)) - 280)).toBeLessThanOrEqual(2);
  await expect.poll(() => savedWidth(page)).toBe(280);
});

test('a narrow window caps the pane at half its width without losing the saved width', async ({ dashboard: page }) => {
  await handle(page).focus();
  await page.keyboard.press('End');
  await expect.poll(() => savedWidth(page)).toBe(600);

  await page.setViewportSize({ width: 800, height: 800 });
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '400');
  expect(Math.abs((await paneWidth(page)) - 400)).toBeLessThanOrEqual(2);
  const main = await page.getByRole('main', { name: 'Saved groups' }).boundingBox();
  expect(main?.width ?? 0).toBeGreaterThanOrEqual(398);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(
    true,
  );
  expect(await savedWidth(page)).toBe(600);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '600');
  expect(Math.abs((await paneWidth(page)) - 600)).toBeLessThanOrEqual(2);
});

test('the handle has no serious accessibility problems', async ({ dashboard: page }) => {
  await handle(page).focus();
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = res.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} at ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(bad).toEqual([]);
});
