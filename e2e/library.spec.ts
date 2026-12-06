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
      home: { id: 'home', name: 'Home', parentId: null, order: 2, createdAt: 1 },
    },
    tags: {},
    deletedDefaultTags: [],
  },
  'g:g1': group('g1', 'Alpha', 'work', 1, ['a1', 'a2']),
  'g:g2': group('g2', 'Beta', 'work', 2, ['b1']),
  'g:g3': group('g3', 'Gamma', 'home', 1, ['c1']),
};

test('drag handles stay on every group and tab after switching folders', async ({ dashboard: page }) => {
  await seed(page, library);
  const folders = page.getByRole('navigation', { name: 'Folders' });
  for (const name of ['Work', 'Home', 'Work', 'All groups']) {
    await folders.getByText(name, { exact: true }).click();
    const cards = page.locator('.group-card');
    await expect(cards.first()).toBeVisible();
    for (const card of await cards.all()) await expect(card.locator('.group-head .drag-handle')).toBeEnabled();
    for (const row of await page.locator('.tab-row').all()) await expect(row.locator('.drag-handle')).toBeEnabled();
  }
});

test('drag a group onto another folder, then undo', async ({ dashboard: page }) => {
  await seed(page, library);
  const folders = page.getByRole('navigation', { name: 'Folders' });
  await folders.getByText('Work', { exact: true }).click();
  const beta = page.locator('.group-card', { hasText: 'Beta' });
  await beta.locator('.group-head .drag-handle').dragTo(folders.getByText('Home', { exact: true }), { steps: 12 });
  await expect(page.locator('.group-card', { hasText: 'Beta' })).toHaveCount(0);
  // @dnd-kit/core swallows clicks for 50 ms after a drag ends, and the group can leave the list sooner than that, so
  // a click straight away is lost at random. A person never clicks that fast; the pause stands in for them.
  await page.waitForTimeout(100);
  await folders.getByText('Home', { exact: true }).click();
  await expect(page.locator('.group-card', { hasText: 'Beta' })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.group-card', { hasText: 'Beta' })).toHaveCount(0);
});

test('rename a folder by double-click and by F2', async ({ dashboard: page }) => {
  await seed(page, library);
  const folders = page.getByRole('navigation', { name: 'Folders' });
  // The name editor takes focus on the next animation frame. Keys sent before then land on the focused tree row,
  // where letters are shortcuts (M opens the move picker), so wait for the editor to have focus before typing.
  const editor = folders.getByRole('textbox', { name: 'Folder name' });
  await folders.getByText('Home', { exact: true }).dblclick();
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('House');
  await page.keyboard.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect(folders.getByText('House', { exact: true })).toBeVisible();
  await folders.getByText('House', { exact: true }).click();
  await expect(folders.getByRole('treeitem', { name: /House/ })).toBeFocused();
  await page.keyboard.press('F2');
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Home again');
  await page.keyboard.press('Enter');
  await expect(folders.getByText('Home again', { exact: true })).toBeVisible();
});

test('search finds tabs across folders', async ({ dashboard: page }) => {
  await seed(page, library);
  await page.keyboard.press('/');
  await page.keyboard.type('c1');
  await expect(page.locator('.tab-row')).toHaveCount(1);
  await expect(page.locator('.group-card', { hasText: 'Gamma' })).toBeVisible();
});
