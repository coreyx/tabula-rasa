/**
 * Dropping a tab group onto a sub-folder in real Chromium. A sub-folder shows in two places while its parent folder
 * is open: as a row in the Folders pane and as a chip above the group list. Both must take a dropped group, and only
 * the one under the pointer may highlight. The Unfiled row is checked too, since it had the same fault.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, seed, test } from './fixtures';

const tab = (id: string) => ({ id, url: `https://example.com/${id}`, title: `Tab ${id}` });
const group = (id: string, title: string, folderId: string | null, order: number, tabs: string[]) => ({
  id, title, folderId, order, createdAt: order, updatedAt: order, tagIds: [], tabs: tabs.map(tab),
});
const library = {
  core: {
    version: 1,
    folders: {
      work: { id: 'work', name: 'Work', parentId: null, order: 1, createdAt: 1 },
      sub: { id: 'sub', name: 'Sub', parentId: 'work', order: 1, createdAt: 1 },
      home: { id: 'home', name: 'Home', parentId: null, order: 2, createdAt: 1 },
    },
    tags: {},
    deletedDefaultTags: [],
  },
  'g:g1': group('g1', 'Alpha', 'work', 1, ['a1', 'a2']),
  'g:g2': group('g2', 'Beta', 'work', 2, ['b1']),
  'g:g3': group('g3', 'Gamma', 'home', 1, ['c1']),
};

const folderPane = (page: Page) => page.getByRole('navigation', { name: 'Folders' });
const subRow = (page: Page) => folderPane(page).locator('.tree-row', { hasText: 'Sub' });
const subChip = (page: Page) => page.locator('.subfolders .chip', { hasText: 'Sub' });
const card = (page: Page, title: string) => page.locator('.group-card', { hasText: title });

/**
 * Picks up a group by its drag handle and holds it over `target`, leaving the mouse button down so the caller can
 * check the hover highlight before releasing. The pointer moves in small steps, as a person's would, because the
 * drag only starts after a few pixels of movement.
 */
async function holdGroupOver(page: Page, title: string, target: Locator) {
  const handle = (await card(page, title).locator('.group-head .drag-handle').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 12, handle.y + handle.height / 2 + 12, { steps: 4 });
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
}

/**
 * Releases the dragged group and waits out the drag library's click guard. `@dnd-kit/core` swallows clicks for 50 ms
 * after a drag ends, so the click that opens the destination folder is lost if it comes straight after the release.
 * A person never clicks that fast; the pause stands in for them and keeps the tests from failing at random.
 */
async function drop(page: Page) {
  await page.mouse.up();
  await page.waitForTimeout(100);
}

/** Opens a folder from the Folders pane by its name. */
async function open(page: Page, name: string) {
  await folderPane(page).locator('.tree-row', { hasText: name }).first().click();
}

test('a group dropped on a sub-folder row with its parent open moves there, then undo', async ({ dashboard: page }) => {
  await seed(page, library);
  await open(page, 'Work');
  await expect(subChip(page)).toBeVisible();
  await holdGroupOver(page, 'Beta', subRow(page));
  await expect(subRow(page)).toHaveClass(/drop-inside/);
  await expect(subChip(page)).not.toHaveClass(/drop-inside/);
  await drop(page);
  await expect(card(page, 'Beta')).toHaveCount(0);
  await open(page, 'Sub');
  await expect(card(page, 'Beta')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(card(page, 'Beta')).toHaveCount(0);
  await open(page, 'Work');
  await expect(card(page, 'Beta')).toBeVisible();
});

test('a sub-folder row still takes a group after its parent folder was opened and left', async ({ dashboard: page }) => {
  await seed(page, library);
  await open(page, 'Work');
  await expect(subChip(page)).toBeVisible();
  await open(page, 'Home');
  await holdGroupOver(page, 'Gamma', subRow(page));
  await expect(subRow(page)).toHaveClass(/drop-inside/);
  await drop(page);
  await expect(card(page, 'Gamma')).toHaveCount(0);
  await open(page, 'Sub');
  await expect(card(page, 'Gamma')).toBeVisible();
});

test('the sub-folder chip above the group list still takes a group', async ({ dashboard: page }) => {
  await seed(page, library);
  await open(page, 'Work');
  await holdGroupOver(page, 'Beta', subChip(page));
  await expect(subChip(page)).toHaveClass(/drop-inside/);
  await expect(subRow(page)).not.toHaveClass(/drop-inside/);
  await drop(page);
  await expect(card(page, 'Beta')).toHaveCount(0);
  await open(page, 'Sub');
  await expect(card(page, 'Beta')).toBeVisible();
});

test('the Unfiled row takes a group', async ({ dashboard: page }) => {
  await seed(page, library);
  await open(page, 'Work');
  const unfiled = folderPane(page).locator('.tree-row.special', { hasText: 'Unfiled' });
  await holdGroupOver(page, 'Beta', unfiled);
  await expect(unfiled).toHaveClass(/drop-inside/);
  await drop(page);
  await expect(card(page, 'Beta')).toHaveCount(0);
  await open(page, 'Unfiled');
  await expect(card(page, 'Beta')).toBeVisible();
});
