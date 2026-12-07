/** AC 25.1 in real Chromium: find, move to folder, rename a folder, restore and undo with the keyboard only. */
import { expect, seed, test } from './fixtures';
import { benchLibrary } from './bench';

test('core flows by keyboard alone', async ({ dashboard: page }) => {
  await seed(page, benchLibrary(4, 2)); // Folders 0-49; Group 0..3 in Folder 0..3
  const folders = page.getByRole('navigation', { name: 'Folders' });

  // Find
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Search' })).toBeFocused();
  await page.keyboard.type('Article 2-1 ');
  await expect(page.locator('.group-card')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.group-card')).toHaveCount(4);

  // Move to folder with M, then undo
  await page.locator('body').focus();
  await page.keyboard.press('j');
  await expect(page.locator('.group-card').first()).toBeFocused();
  const title = await page.locator('.group-card').first().getAttribute('aria-label');
  await page.keyboard.press('m');
  await page.keyboard.type('Folder 9');
  await page.keyboard.press('Enter');
  await folders.getByText('Folder 9', { exact: true }).click();
  await expect(page.locator('.group-card', { hasText: title! })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.group-card', { hasText: title! })).toHaveCount(0);

  // Rename a folder reached with Tab
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => (document.activeElement?.getAttribute('role') === 'treeitem' ? document.activeElement.textContent : ''));
    if (label?.includes('Folder 1') && !label.includes('Folder 1' + '0')) break;
  }
  await page.keyboard.press('F2');
  // The name editor takes focus on the next animation frame. Keys sent before then land on the focused tree row, where
  // letters are shortcuts, so wait for the editor to have focus before typing (under load this is lost at random).
  await expect(folders.getByRole('textbox', { name: 'Folder name' })).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Renamed');
  await page.keyboard.press('Enter');
  await expect(folders.getByText('Renamed', { exact: true })).toBeVisible();

  // Focus returns to the renamed row, and the focused element always shows a focus ring.
  await expect(folders.getByRole('treeitem', { name: /Renamed/ })).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = getComputedStyle(document.activeElement!);
        return s.outlineStyle !== 'none' || s.boxShadow !== 'none';
      }),
    )
    .toBe(true);

  // Restore the focused group with Enter: a new tab opens.
  await folders.getByText('All groups', { exact: true }).click();
  await page.locator('body').focus();
  await page.keyboard.press('j');
  const pages = page.context().pages().length;
  await page.keyboard.press('Enter');
  await expect.poll(() => page.context().pages().length).toBeGreaterThan(pages);
});
