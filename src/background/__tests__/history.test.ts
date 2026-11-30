import { beforeEach, describe, expect, it } from 'vitest';
import { addHistory, loadHistory, markTabsSaving } from '../../core/history';
import { saveByMode } from '../save';
import {
  cacheTab,
  ensureHistoryAlarm,
  HISTORY_PURGE_ALARM,
  onTabCreated,
  onTabRemoved,
  onTabUpdated,
  primeTabCache,
  resetTabCacheForTests,
  runHistoryPurge,
  TAB_CACHE_KEY,
} from '../history';
import { registerAll } from '../main';
import { dashUrl, fake, resetBackground, setSettings, tick } from './helpers';

beforeEach(resetBackground);

const DAY = 24 * 60 * 60 * 1000;

describe('recently closed (acceptance 13.1)', () => {
  it('records a closed tab from the session cache', async () => {
    fake()._openWindow([{ url: 'https://a.com/', title: 'A', favIconUrl: 'https://a.com/f.ico' }, { url: 'https://b.com/' }]);
    await primeTabCache();
    const cache = (await chrome.storage.session.get(TAB_CACHE_KEY))[TAB_CACHE_KEY] as Record<string, unknown>;
    expect(Object.keys(cache)).toHaveLength(2);
    const id = fake()._tabs[0].id!;
    await onTabRemoved(id, {}, 5000);
    const list = await loadHistory();
    expect(list).toEqual([{ id: expect.any(String), url: 'https://a.com/', title: 'A', favIconUrl: 'https://a.com/f.ico', closedAt: 5000 }]);
    // The cache entry is gone.
    expect(((await chrome.storage.session.get(TAB_CACHE_KEY))[TAB_CACHE_KEY] as Record<string, unknown>)[id]).toBeUndefined();
  });

  it('follows updates, survives a worker restart and ignores tabs closed by a save', async () => {
    await onTabCreated({ id: 1, url: 'https://x.com/', title: 'X' } as chrome.tabs.Tab);
    await onTabUpdated(1, { status: 'loading' }, { id: 1, url: 'https://ignored.com/' } as chrome.tabs.Tab);
    await onTabUpdated(1, { title: 'Y' }, { id: 1, url: 'https://y.com/', title: 'Y', favIconUrl: 'data:image/png;x' } as chrome.tabs.Tab);
    await onTabUpdated(1, { title: 'Y' }, { id: 1, url: 'https://y.com/', title: 'Y' } as chrome.tabs.Tab);
    await cacheTab({ id: 2, url: 'https://saved.com/' } as chrome.tabs.Tab);
    await cacheTab({ id: 3, url: 'https://incog.com/', incognito: true } as chrome.tabs.Tab);
    await cacheTab({ id: 4 } as chrome.tabs.Tab);
    await cacheTab({ url: 'https://noid.com/' } as chrome.tabs.Tab);
    resetTabCacheForTests(); // simulate the worker restarting
    await markTabsSaving([2]);
    await onTabRemoved(2);
    await onTabRemoved(1, {}, 10);
    await onTabRemoved(3);
    await onTabRemoved(999);
    const list = await loadHistory();
    expect(list.map((e) => [e.url, e.title, e.favIconUrl])).toEqual([['https://y.com/', 'Y', undefined]]);
  });

  it('skips non-web URLs, own pages, and everything when history is off', async () => {
    await cacheTab({ id: 1, url: 'chrome://settings/' } as chrome.tabs.Tab);
    await cacheTab({ id: 2, url: dashUrl() } as chrome.tabs.Tab);
    await cacheTab({ id: 3, url: 'file:///home/x.html', title: 'file' } as chrome.tabs.Tab);
    await cacheTab({ id: 4, url: 'https://off.com/' } as chrome.tabs.Tab);
    await onTabRemoved(1);
    await onTabRemoved(2);
    await onTabRemoved(3);
    await setSettings({ historyEnabled: false });
    await onTabRemoved(4);
    expect((await loadHistory()).map((e) => e.url)).toEqual(['file:///home/x.html']);
  });

  it('end to end: saving does not add history, closing does', async () => {
    registerAll();
    fake()._openWindow([{ url: 'https://pin.com/', pinned: true }, { url: 'https://a.com/' }, { url: 'https://b.com/' }]);
    await primeTabCache();
    await setSettings({ saveInBackground: true });
    await saveByMode('all');
    for (let i = 0; i < 5; i++) await tick();
    expect(await loadHistory()).toEqual([]);
    await chrome.tabs.remove(fake()._tabs.find((t) => t.url === 'https://pin.com/')!.id!);
    for (let i = 0; i < 5; i++) await tick();
    expect((await loadHistory()).map((e) => e.url)).toEqual(['https://pin.com/']);
  });

  it('primes the cache and drops entries of tabs that no longer exist', async () => {
    await cacheTab({ id: 777, url: 'https://gone.com/' } as chrome.tabs.Tab);
    fake()._openWindow([{ url: 'https://here.com/' }, { url: 'https://inc.com/', incognito: true }]);
    await primeTabCache();
    const cache = (await chrome.storage.session.get(TAB_CACHE_KEY))[TAB_CACHE_KEY] as Record<string, { url: string }>;
    expect(Object.values(cache).map((e) => e.url)).toEqual(['https://here.com/']);
    await primeTabCache(); // unchanged: no write needed
  });
});

describe('history retention (acceptance 13.2)', () => {
  it('purges with the configured number of days via a daily alarm', async () => {
    const now = 400 * DAY;
    await addHistory([
      { url: 'https://old.com/', title: 'o', closedAt: now - 8 * DAY },
      { url: 'https://new.com/', title: 'n', closedAt: now - DAY },
    ]);
    await setSettings({ historyDays: 7 });
    expect(await runHistoryPurge(now)).toBe(1);
    expect((await loadHistory()).map((e) => e.url)).toEqual(['https://new.com/']);
    await ensureHistoryAlarm();
    expect(fake().alarms._alarms[HISTORY_PURGE_ALARM]).toMatchObject({ periodInMinutes: 1440 });
    fake().alarms._alarms[HISTORY_PURGE_ALARM].periodInMinutes = 1;
    await ensureHistoryAlarm(); // existing alarm kept
    expect(fake().alarms._alarms[HISTORY_PURGE_ALARM].periodInMinutes).toBe(1);
  });
});
