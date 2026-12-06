/**
 * The toolbar button's default, in real Chromium: on a fresh profile a click opens the save menu, and Settings shows
 * that choice. A stored "Save all tabs" still wins over the default.
 */
import type { BrowserContext, Worker } from '@playwright/test';
import { expect, test } from './fixtures';

async function serviceWorker(context: BrowserContext): Promise<Worker> {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  return worker;
}

/** The popup page Chrome shows on a toolbar click, or '' when the click goes to the extension instead. */
function toolbarPopup(worker: Worker): Promise<string> {
  return worker.evaluate(() => chrome.action.getPopup({}));
}

test('a fresh install opens the save menu from the toolbar button', async ({ context, extensionId, dashboard }) => {
  const worker = await serviceWorker(context);
  await expect.poll(() => toolbarPopup(worker)).toMatch(new RegExp(`^chrome-extension://${extensionId}/popup\\.html$`));

  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html#/settings`);
  await expect(dashboard.getByRole('combobox', { name: 'When I click the toolbar button' })).toHaveValue('popup');
});

test('a stored "Save all tabs" choice is kept', async ({ context, extensionId, dashboard }) => {
  const worker = await serviceWorker(context);
  // A fresh install does two things that read the settings and write them back: the install handler sets the toolbar
  // popup, and the welcome page it opens saves "onboarded". A setting stored in between is overwritten by whichever
  // finishes last, so wait for both before storing one. Real use never changes a setting within milliseconds of
  // installing.
  await expect.poll(() => toolbarPopup(worker)).toBe(`chrome-extension://${extensionId}/popup.html`);
  await expect
    .poll(() => dashboard.evaluate(async () => ((await chrome.storage.local.get('settings')).settings as { onboarded?: boolean } | undefined)?.onboarded))
    .toBe(true);
  await dashboard.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...(settings ?? {}), toolbarAction: 'save' } });
  });
  await expect.poll(() => toolbarPopup(worker)).toBe('');
});
