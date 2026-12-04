/**
 * Dropping folders on the lines between folders in the Folders pane, in real Chromium. A line takes the level of the
 * gap it sits in: between two top-level folders a folder lands at the top level, and between sub-folders it lands in
 * that sub-folder list. Moving the pointer sideways while dragging still nests or un-nests one level from there.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, seed, test } from './fixtures';

const folder = (id: string, name: string, parentId: string | null, order: number) => ({ id, name, parentId, order, createdAt: 1 });
const library = {
  core: {
    version: 1,
    folders: {
      work: folder('work', 'Work', null, 1),
      drafts: folder('drafts', 'Drafts', 'work', 1),
      notes: folder('notes', 'Notes', 'work', 2),
      home: folder('home', 'Home', null, 2),
      misc: folder('misc', 'Misc', null, 3),
    },
    tags: {},
    deletedDefaultTags: [],
  },
};

/** Width of one nesting level in the tree, in CSS pixels (FOLDER_INDENT in src/ui/dnd/resolve.ts). */
const INDENT = 14;

const folderPane = (page: Page) => page.getByRole('navigation', { name: 'Folders' });
const row = (page: Page, name: string) => folderPane(page).locator('.tree-row[role="treeitem"]:not(.special)', { hasText: name });

/** The folder tree as "name@level" strings, in the order the rows show. */
async function tree(page: Page): Promise<string[]> {
  return folderPane(page)
    .locator('.tree-row[role="treeitem"]:not(.special)')
    .evaluateAll((rows) => rows.map((r) => `${r.querySelector('.tree-name')?.textContent ?? ''}@${r.getAttribute('aria-level')}`));
}

/**
 * Picks up a folder by its drag handle and holds it over the bottom quarter of `target` (the line below that row),
 * moving `dx` pixels sideways from where the drag started. The mouse button stays down so the caller can check the
 * drop line before releasing. Moves in small steps, as a person's would, since the drag starts after a few pixels.
 */
async function holdFolderBelow(page: Page, name: string, target: Locator, dx = 0) {
  const handle = (await row(page, name).getByRole('button', { name: `Drag to move or nest ${name}` }).boundingBox())!;
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 12, { steps: 4 });
  const box = (await target.boundingBox())!;
  await page.mouse.move(x + dx, box.y + box.height * 0.88, { steps: 12 });
}

test('a sub-folder dropped on the line between two top-level folders becomes top level, then undo', async ({ dashboard: page }) => {
  await seed(page, library);
  await expect.poll(() => tree(page)).toEqual(['Work@1', 'Drafts@2', 'Notes@2', 'Home@1', 'Misc@1']);
  await holdFolderBelow(page, 'Drafts', row(page, 'Home'));
  await expect(row(page, 'Home')).toHaveClass(/drop-after/);
  await expect(row(page, 'Home')).toHaveAttribute('data-drop-depth', '0');
  await page.mouse.up();
  await expect.poll(() => tree(page)).toEqual(['Work@1', 'Notes@2', 'Home@1', 'Drafts@1', 'Misc@1']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => tree(page)).toEqual(['Work@1', 'Drafts@2', 'Notes@2', 'Home@1', 'Misc@1']);
});

test('a folder dropped on the line between two sub-folders joins that sub-folder list', async ({ dashboard: page }) => {
  await seed(page, library);
  await expect.poll(() => tree(page)).toEqual(['Work@1', 'Drafts@2', 'Notes@2', 'Home@1', 'Misc@1']);
  await holdFolderBelow(page, 'Misc', row(page, 'Drafts'));
  await expect(row(page, 'Drafts')).toHaveAttribute('data-drop-depth', '1');
  await page.mouse.up();
  await expect.poll(() => tree(page)).toEqual(['Work@1', 'Drafts@2', 'Misc@2', 'Notes@2', 'Home@1']);
});

test('moving one indent right on the line between two top-level folders still nests in the folder above', async ({ dashboard: page }) => {
  await seed(page, library);
  await expect.poll(() => tree(page)).toEqual(['Work@1', 'Drafts@2', 'Notes@2', 'Home@1', 'Misc@1']);
  await holdFolderBelow(page, 'Drafts', row(page, 'Home'), INDENT + 2);
  await expect(row(page, 'Home')).toHaveAttribute('data-drop-depth', '1');
  await page.mouse.up();
  await expect.poll(() => tree(page)).toEqual(['Work@1', 'Notes@2', 'Home@1', 'Drafts@2', 'Misc@1']);
});
