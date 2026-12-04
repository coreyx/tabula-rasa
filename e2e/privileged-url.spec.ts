/**
 * Saved browser pages in real Chromium, against the built extension: chrome:// pages that Chrome lets an
 * extension open reopen from the list and leave it, and a file:// link opens while the extension has file access
 * and is kept, with a message that says why and a button to the switch, when that access is off.
 */
import type { Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, seed, test } from './fixtures';

const tab = (id: string, url: string, title: string) => ({ id, url, title });
const group = (id: string, title: string, tabs: ReturnType<typeof tab>[]) => ({
  id,
  title,
  folderId: null,
  order: 1,
  createdAt: 1,
  updatedAt: 1,
  tagIds: [],
  tabs,
});
const library = (g: ReturnType<typeof group>) => ({
  core: { version: 1, folders: {}, tags: {}, deletedDefaultTags: [] },
  [`g:${g.id}`]: g,
  // "Remove tabs from the list when I open them" is on by default; set it anyway so the test says what it relies on.
  settings: { removeAfterRestore: true },
});

/** URLs of every open tab, read through the extension's own tabs permission (pendingUrl covers a page still loading). */
const openUrls = (page: Page) =>
  page.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.url || t.pendingUrl || ''));

test('a saved chrome://extensions/ tab reopens and leaves the list', async ({ dashboard: page }) => {
  await seed(page, library(group('g', 'Browser pages', [tab('ext', 'chrome://extensions/', 'Extensions')])));
  await page.locator('[data-tab-id="ext"] a.tab-title').click();
  await expect.poll(() => openUrls(page)).toContain('chrome://extensions/');
  await expect(page.locator('[data-tab-id="ext"]')).toHaveCount(0);
  await expect(page.getByText('Opened and removed from the list')).toBeVisible();
});

test('restoring a group of chrome:// pages opens them all and empties the group', async ({ dashboard: page }) => {
  await seed(
    page,
    library(
      group('g', 'Browser pages', [
        tab('ver', 'chrome://version/', 'About Version'),
        tab('set', 'chrome://settings/', 'Settings'),
      ]),
    ),
  );
  await page.locator('.group-card', { hasText: 'Browser pages' }).getByRole('button', { name: 'Restore', exact: true }).click();
  await expect.poll(() => openUrls(page)).toEqual(expect.arrayContaining(['chrome://version/', 'chrome://settings/']));
  await expect(page.locator('[data-tab-id="ver"], [data-tab-id="set"]')).toHaveCount(0);
  await expect(page.getByText(/couldn’t be opened/)).toHaveCount(0);
});

test('a saved file:// tab opens with file access, and is kept with a message without it', async ({ extensionId, dashboard: page }) => {
  const file = pathToFileURL(join(mkdtempSync(join(tmpdir(), 'tr-file-')), 'notes.html')).href;
  writeFileSync(new URL(file), '<title>Notes</title><p>Notes</p>');
  const filesGroup = library(group('g', 'Local files', [tab('file', file, 'Notes')]));

  // Chrome turns "Allow access to file URLs" on for an extension loaded from the command line, so the link opens.
  expect(await page.evaluate(() => chrome.extension.isAllowedFileSchemeAccess())).toBe(true);
  await seed(page, filesGroup);
  await page.locator('[data-tab-id="file"] a.tab-title').click();
  await expect.poll(() => openUrls(page)).toContain(file);
  await expect(page.locator('[data-tab-id="file"]')).toHaveCount(0);

  // Turning the switch off on chrome://extensions reloads the extension, and Chrome then refuses to load a
  // command-line extension's pages, so the page is told the switch is off instead. Chrome's own refusal of file
  // links without access is covered by the unit tests' fake.
  await seed(page, filesGroup);
  await page.evaluate(() =>
    Object.defineProperty(chrome.extension, 'isAllowedFileSchemeAccess', { value: async () => false }),
  );
  const before = (await openUrls(page)).filter((u) => u === file).length;
  await page.locator('[data-tab-id="file"] a.tab-title').click();
  await expect(page.getByText(/Turn on “Allow access to file URLs” for Tabula Rasa/)).toBeVisible();
  await expect(page.locator('[data-tab-id="file"]')).toHaveCount(1);
  expect((await openUrls(page)).filter((u) => u === file).length).toBe(before);

  // The message's button opens the extension's details page, where the switch is.
  await page.getByRole('button', { name: 'Open settings' }).click();
  await expect.poll(() => openUrls(page)).toContain(`chrome://extensions/?id=${extensionId}`);
});
