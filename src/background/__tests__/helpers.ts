import type { ChromeFake } from '../../../test/chrome-fake';
import { saveSettings, type Settings } from '../../core/settings';
import { setStoreForTests, Store } from '../../core/store';
import { resetRunStateForTests } from '../backups';
import { resetTabCacheForTests } from '../history';

export const fake = () => chrome as unknown as ChromeFake;
export const dashUrl = () => chrome.runtime.getURL('dashboard.html');

/** Fresh store and module caches for each test (the chrome fake itself is replaced by test/setup.ts). */
export function resetBackground() {
  setStoreForTests(new Store());
  resetTabCacheForTests();
  resetRunStateForTests();
}

export const setSettings = (patch: Partial<Settings>) => saveSettings(patch);

export async function libraryGroups() {
  const raw = await chrome.storage.local.get(null);
  return Object.entries(raw)
    .filter(([k]) => k.startsWith('g:'))
    .map(([, v]) => v as import('../../core/model').Group);
}

export const tick = () => new Promise((r) => setTimeout(r, 0));
