/** Recently closed tabs: session tab cache and tabs.onRemoved recording (REQ-13). */
import { addHistory, consumeSavingTabId, isHistoryWorthy, purgeHistory } from '../core/history';
import { isOwnPage } from '../core/restore';
import { loadSettings } from '../core/settings';

export const TAB_CACHE_KEY = 'tabCache';
export const HISTORY_PURGE_ALARM = 'history-purge';

export interface CachedTab {
  url: string;
  title: string;
  favIconUrl?: string;
}
type Cache = Record<string, CachedTab>;

let cache: Cache | null = null;
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function getCache(): Promise<Cache> {
  if (!cache) {
    const raw = await chrome.storage.session.get(TAB_CACHE_KEY);
    const v = raw[TAB_CACHE_KEY];
    cache = v && typeof v === 'object' ? (v as Cache) : {};
  }
  return cache;
}

/** For tests: forget the in-memory cache (the session copy stays). */
export function resetTabCacheForTests() {
  cache = null;
  queue = Promise.resolve();
}

function entryOf(tab: chrome.tabs.Tab): CachedTab | null {
  const url = tab.url || tab.pendingUrl;
  if (!url) return null;
  const e: CachedTab = { url, title: tab.title || url };
  if (tab.favIconUrl && !tab.favIconUrl.startsWith('data:')) e.favIconUrl = tab.favIconUrl;
  return e;
}

const same = (a: CachedTab | undefined, b: CachedTab) => !!a && a.url === b.url && a.title === b.title && a.favIconUrl === b.favIconUrl;

export function cacheTab(tab: chrome.tabs.Tab): Promise<void> {
  return serial(async () => {
    if (tab.id === undefined || tab.incognito) return;
    const e = entryOf(tab);
    if (!e) return;
    const c = await getCache();
    if (same(c[tab.id], e)) return;
    c[tab.id] = e;
    await chrome.storage.session.set({ [TAB_CACHE_KEY]: c });
  });
}

/** Fills the cache with every open tab (tabs opened before the worker started are otherwise unknown). */
export function primeTabCache(): Promise<void> {
  return serial(async () => {
    const tabs = await chrome.tabs.query({});
    const c = await getCache();
    const open = new Set<string>();
    let changed = false;
    for (const t of tabs) {
      if (t.id === undefined || t.incognito) continue;
      open.add(String(t.id));
      const e = entryOf(t);
      if (e && !same(c[t.id], e)) {
        c[t.id] = e;
        changed = true;
      }
    }
    for (const k of Object.keys(c)) if (!open.has(k)) { delete c[k]; changed = true; }
    if (changed) await chrome.storage.session.set({ [TAB_CACHE_KEY]: c });
  });
}

export function onTabCreated(tab: chrome.tabs.Tab): Promise<void> {
  return cacheTab(tab);
}

export function onTabUpdated(_id: number, change: chrome.tabs.OnUpdatedInfo | Record<string, unknown>, tab: chrome.tabs.Tab): Promise<void> {
  const c = change as chrome.tabs.OnUpdatedInfo;
  if (c.url === undefined && c.title === undefined && c.favIconUrl === undefined && c.status !== 'complete') return Promise.resolve();
  return cacheTab(tab);
}

/** Records a closed tab in history unless Tabula Rasa closed it while saving. */
export async function onTabRemoved(tabId: number, _info?: unknown, now: number = Date.now()): Promise<void> {
  const entry = await serial(async () => {
    const c = await getCache();
    const e = c[tabId];
    if (e) {
      delete c[tabId];
      await chrome.storage.session.set({ [TAB_CACHE_KEY]: c });
    }
    return e;
  });
  if (await consumeSavingTabId(tabId)) return;
  if (!entry || !isHistoryWorthy(entry.url) || isOwnPage(entry.url)) return;
  const settings = await loadSettings();
  if (!settings.historyEnabled) return;
  await addHistory({ url: entry.url, title: entry.title, favIconUrl: entry.favIconUrl, closedAt: now });
}

export async function ensureHistoryAlarm(): Promise<void> {
  const existing = await chrome.alarms.get(HISTORY_PURGE_ALARM);
  if (!existing) await chrome.alarms.create(HISTORY_PURGE_ALARM, { delayInMinutes: 1, periodInMinutes: 24 * 60 });
}

export async function runHistoryPurge(now: number = Date.now()): Promise<number> {
  const s = await loadSettings();
  return purgeHistory(s.historyDays, now);
}
