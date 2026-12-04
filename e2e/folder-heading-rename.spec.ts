/**
 * Renaming the open folder from the heading above its groups, in real Chromium: by double-click and by the pencil
 * button, in the dashboard (with the folder hidden inside a collapsed parent in the tree) and in the side panel,
 * which has no folder tree at all.
 */
import type { Page } from '@playwright/test';
import { expect, seed, test } from './fixtures';

const tab = (id: string) => ({ id, url: `https://example.com/${id}`, title: `Tab ${id}` });
const group = (id: string, title: string, folderId: string | null, order: number) => ({
  id, title, folderId, order, createdAt: order, updatedAt: order, tagIds: [], tabs: [tab(id + 'a')],
});

/** "Research" sits inside "Work", which is collapsed in the folder tree. */
const library = {
  core: {
    version: 1,
    folders: {
      work: { id: 'work', name: 'Work', parentId: null, order: 1, createdAt: 1, collapsed: true },
      research: { id: 'research', name: 'Research', parentId: 'work', order: 1, createdAt: 1 },
    },
    tags: {},
    deletedDefaultTags: [],
  },
  'g:g1': group('g1', 'Alpha', 'research', 1),
  'g:g2': group('g2', 'Beta', 'work', 2),
};

/** The folder's name as saved in the extension's storage. */
const savedName = (page: Page, id: string) =>
  page.evaluate(async (folderId) => {
    const { core } = await chrome.storage.local.get('core');
    return (core as { folders: Record<string, { name: string }> }).folders[folderId].name;
  }, id);

/**
 * Types a new name into the open folder-name editor and presses `key`. The editor takes focus on the next animation
 * frame, so wait for it first: keys sent earlier would land on whatever had focus.
 */
async function typeName(page: Page, name: string, key: 'Enter' | 'Escape') {
  const input = page.getByRole('main').getByRole('textbox', { name: 'Folder name' });
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press(key);
  await expect(input).toHaveCount(0);
}

test('rename the open folder from its heading in the dashboard', async ({ dashboard: page }) => {
  await page.evaluate(() => localStorage.setItem('tr:folder', 'research'));
  await seed(page, library);
  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { level: 2 });
  await expect(heading).toHaveText('Research');
  await expect(main.locator('.group-card', { hasText: 'Alpha' })).toBeVisible();

  // Double-click works even though the folder's row is hidden inside its collapsed parent in the tree.
  await heading.getByText('Research', { exact: true }).dblclick();
  await typeName(page, 'Quarterly research', 'Enter');
  await expect(heading).toHaveText('Quarterly research');
  await expect.poll(() => savedName(page, 'research')).toBe('Quarterly research');

  // The pencil button opens the same editor; Esc keeps the name.
  await main.getByRole('button', { name: 'Rename Quarterly research' }).click();
  await typeName(page, 'Something else', 'Escape');
  await expect(heading).toHaveText('Quarterly research');
  await expect(heading).toBeFocused();

  // The tree shows the new name once its parent is expanded, and the name survives a reload.
  const folders = page.getByRole('navigation', { name: 'Folders' });
  await folders.getByRole('treeitem', { name: /Work/ }).getByRole('button', { name: 'Expand' }).click();
  await expect(folders.getByText('Quarterly research', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText('Quarterly research');
});

test('rename the open folder from its heading in the side panel', async ({ context, extensionId, dashboard }) => {
  await seed(dashboard, library);
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await page.locator('#sp-folder').selectOption('research');
  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { level: 2 });
  await expect(heading).toHaveText('Research');

  await main.getByRole('button', { name: 'Rename Research' }).click();
  await typeName(page, 'Reading for the quarterly research review', 'Enter');
  await expect(heading).toHaveText('Reading for the quarterly research review');
  await expect(page.locator('#sp-folder option[value="research"]')).toContainText('Reading for the quarterly research review');
  await expect.poll(() => savedName(page, 'research')).toBe('Reading for the quarterly research review');
  // A long name stays inside the narrow panel.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
