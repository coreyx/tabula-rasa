/**
 * Restoring saved tabs into the browser (REQ-7, REQ-8). Used by extension pages and the service worker.
 */
import { type Id, type SavedTab, type TabGroupColor } from './model';
import { deleteTabs } from './ops';
import { recordActivity } from './stats';
import type { Store } from './store';

export type RestoreWhere = 'current' | 'new' | 'smart';

export interface RestoreOptions {
  where: RestoreWhere;
  /** Open without focusing the window / activating tabs. */
  background?: boolean;
  /** Recreate native tab groups from SavedTab.nativeGroup. */
  nativeGroups?: boolean;
  /** Window to treat as "current" (defaults to chrome.windows.getCurrent()). */
  windowId?: number;
  /** Put all restored (non-pinned) tabs into one native tab group with this title. */
  asTabGroup?: { title: string; color?: TabGroupColor };
}

export interface RestoreResult {
  opened: Id[];
  failed: Id[];
  /** The failed tabs that are file:// links, kept because "Allow access to file URLs" is off. */
  needFileAccess: Id[];
  /** Window the tabs went to, when any opened. */
  windowId?: number;
}

/**
 * Schemes restore never opens. The first four run code or embed content instead of opening a page (editing a
 * link refuses the same ones); Chrome refuses the last two from the tabs and windows APIs.
 */
const UNOPENABLE_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'blob:', 'chrome-untrusted:', 'devtools:']);

/**
 * Chrome's debug pages, which crash, hang, kill, quit or restart the browser or a renderer. Chrome refuses most of
 * them from the tabs API; they are refused here too so that a saved list can never take the browser down, whatever
 * Chrome version runs it.
 */
export const BROWSER_DEBUG_HOSTS: ReadonlySet<string> = new Set([
  'crash',
  'crashdump',
  'hang',
  'shorthang',
  'kill',
  'quit',
  'restart',
  'uithreadhang',
  'delayeduithreadhang',
  'inducebrowsercrashforrealz',
  'memory-exhaust',
  'gpuclean',
  'gpucrash',
  'gpuhang',
  'badcastcrash',
  'checkcrash',
  'memory-pressure-critical',
  'memory-pressure-moderate',
  'webuijserror',
]);

/**
 * False for URLs restore won't try to open: empty ones, code and embedded-content schemes, pages Chrome refuses
 * from the tabs API, and Chrome's debug pages. Ordinary chrome:// pages (settings, extensions, history...), other
 * extensions' pages, view-source: and about: pages are allowed, because Chrome opens them for an extension.
 * `about:` is checked like `chrome://` because Chrome rewrites `about:kill` to `chrome://kill/`. file:// URLs pass
 * here; whether they open depends on file access (see {@link fileAccessAllowed}).
 */
export function isRestorable(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const u = url.trim().toLowerCase();
  if (!u) return false;
  const scheme = /^([a-z][a-z0-9+.-]*:)/.exec(u)?.[1];
  if (scheme && UNOPENABLE_SCHEMES.has(scheme)) return false;
  if (scheme === 'chrome:' || scheme === 'about:') {
    const host = u.slice(scheme.length).replace(/^\/\//, '').split(/[/?#]/, 1)[0];
    if (BROWSER_DEBUG_HOSTS.has(host)) return false;
  }
  return true;
}

/** True for file:// URLs, which Chrome opens for an extension only when "Allow access to file URLs" is on. */
export function isFileUrl(url: string): boolean {
  return /^\s*file:/i.test(url);
}

/** Whether "Allow access to file URLs" is on for this extension. False when Chrome can't tell us. */
export async function fileAccessAllowed(): Promise<boolean> {
  try {
    return !!(await chrome.extension.isAllowedFileSchemeAccess());
  } catch {
    return false;
  }
}

export const extensionBaseUrl = () => chrome.runtime.getURL('');

/** True for Tabula Rasa's own pages (dashboard, side panel, popup, welcome). */
export function isOwnPage(url: string | undefined): boolean {
  return !!url && url.startsWith(extensionBaseUrl());
}

async function currentWindowId(given?: number): Promise<number | undefined> {
  if (given !== undefined) return given;
  try {
    const w = await chrome.windows.getCurrent();
    return w?.id;
  } catch {
    return undefined;
  }
}

async function windowHasOnlyOwnPages(windowId: number): Promise<boolean> {
  try {
    const tabs = await chrome.tabs.query({ windowId });
    return tabs.length > 0 && tabs.every((t) => isOwnPage(t.url || t.pendingUrl));
  } catch {
    return false;
  }
}

/** Groups consecutive opened tabs that share a native group key (failed tabs in between do not split a run). */
function nativeRuns(
  opened: { saved: SavedTab; tabId: number }[],
): { info: NonNullable<SavedTab['nativeGroup']>; tabIds: number[] }[] {
  const runs: { info: NonNullable<SavedTab['nativeGroup']>; tabIds: number[] }[] = [];
  let cur: (typeof runs)[number] | null = null;
  for (const o of opened) {
    const ng = o.saved.nativeGroup;
    if (!ng || o.saved.pinned) {
      cur = null;
      continue;
    }
    if (cur && cur.info.key === ng.key) cur.tabIds.push(o.tabId);
    else {
      cur = { info: ng, tabIds: [o.tabId] };
      runs.push(cur);
    }
  }
  return runs;
}

async function makeNativeGroup(windowId: number, tabIds: number[], title: string, color: TabGroupColor | undefined) {
  try {
    const gid = await chrome.tabs.group({ tabIds: tabIds as [number, ...number[]], createProperties: { windowId } });
    const props: chrome.tabGroups.UpdateProperties = { title };
    if (color) props.color = color as chrome.tabGroups.UpdateProperties['color'];
    await chrome.tabGroups.update(gid, props);
  } catch (e) {
    console.warn('Tabula Rasa: could not recreate tab group', e);
  }
}

/**
 * Opens saved tabs. Tabs that cannot be opened are skipped and reported in `failed`; this never throws for one
 * bad tab. 'smart' opens a new window unless the current window holds only Tabula Rasa pages.
 */
export async function restoreTabs(tabs: SavedTab[], opts: RestoreOptions): Promise<RestoreResult> {
  const failedIds: Id[] = [];
  const needFileAccess: Id[] = [];
  const todo: SavedTab[] = [];
  // Asked once per restore, and only when there is a file link, so ordinary restores make no extra call.
  const fileOk = tabs.some((t) => isFileUrl(t.url)) ? await fileAccessAllowed() : true;
  for (const t of tabs) {
    if (!isRestorable(t.url)) failedIds.push(t.id);
    else if (!fileOk && isFileUrl(t.url)) {
      failedIds.push(t.id);
      needFileAccess.push(t.id);
    } else todo.push(t);
  }
  if (!todo.length) return { opened: [], failed: sortByOriginal(tabs, failedIds), needFileAccess };

  const background = !!opts.background;
  let windowId: number | undefined;
  let newWindow = opts.where === 'new';
  if (!newWindow) {
    windowId = await currentWindowId(opts.windowId);
    if (windowId === undefined) newWindow = true;
    else if (opts.where === 'smart') newWindow = !(await windowHasOnlyOwnPages(windowId));
    if (newWindow) windowId = undefined;
  }

  const opened: { saved: SavedTab; tabId: number }[] = [];
  let first = true;
  for (const saved of todo) {
    try {
      if (newWindow && windowId === undefined) {
        const win = await chrome.windows.create({ url: saved.url, focused: !background });
        windowId = win?.id;
        const tabId = win?.tabs?.[0]?.id;
        if (windowId === undefined || tabId === undefined) throw new Error('Window was not created');
        if (saved.pinned) await chrome.tabs.update(tabId, { pinned: true });
        opened.push({ saved, tabId });
      } else {
        const tab = await chrome.tabs.create({
          windowId,
          url: saved.url,
          pinned: !!saved.pinned,
          active: !background && first && !newWindow,
        });
        if (tab.id === undefined) throw new Error('Tab was not created');
        opened.push({ saved, tabId: tab.id });
      }
      first = false;
    } catch (e) {
      console.warn('Tabula Rasa: could not open', saved.url, e);
      failedIds.push(saved.id);
    }
  }

  if (windowId !== undefined && opened.length) {
    if (opts.asTabGroup) {
      const ids = opened.filter((o) => !o.saved.pinned).map((o) => o.tabId);
      if (ids.length) await makeNativeGroup(windowId, ids, opts.asTabGroup.title, opts.asTabGroup.color);
    } else if (opts.nativeGroups) {
      for (const run of nativeRuns(opened)) await makeNativeGroup(windowId, run.tabIds, run.info.title, run.info.color);
    }
    if (!background && !newWindow) {
      try {
        await chrome.windows.update(windowId, { focused: true });
      } catch {
        /* window may be gone */
      }
    }
  }

  return { opened: opened.map((o) => o.saved.id), failed: sortByOriginal(tabs, failedIds), needFileAccess, windowId };
}

/** Puts failed ids back in the order of the saved tabs, so reports list them as the user sees them. */
function sortByOriginal(tabs: SavedTab[], ids: Id[]): Id[] {
  const order = new Map(tabs.map((t, i) => [t.id, i]));
  return [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

export interface RestoreGroupOptions extends Omit<RestoreOptions, 'asTabGroup'> {
  removeAfter: boolean;
  /** "Restore as window": always opens a new window. */
  asWindow?: boolean;
  /** Restore into one native tab group titled like the saved group. */
  asTabGroup?: boolean | { color?: TabGroupColor };
}

async function record(count: number) {
  try {
    if (count > 0) await recordActivity('restored', count);
  } catch (e) {
    console.warn('Tabula Rasa: could not record activity', e);
  }
}

/**
 * Restores a saved group. When removeAfter is set and the group is not locked, the tabs that opened are removed
 * from the library as one undoable change labelled "Restore"; tabs that failed stay.
 */
export async function restoreGroup(store: Store, groupId: Id, opts: RestoreGroupOptions): Promise<RestoreResult> {
  const group = store.getState().groups[groupId];
  if (!group) return { opened: [], failed: [], needFileAccess: [] };
  const { removeAfter, asWindow, asTabGroup, ...rest } = opts;
  const result = await restoreTabs(group.tabs, {
    ...rest,
    where: asWindow ? 'new' : rest.where,
    asTabGroup: asTabGroup
      ? { title: group.title, color: typeof asTabGroup === 'object' ? asTabGroup.color : undefined }
      : undefined,
  });
  await record(result.opened.length);
  if (removeAfter && result.opened.length && !store.getState().groups[groupId]?.locked) {
    await store.apply('Restore', (s) => deleteTabs(s, result.opened));
  }
  return result;
}

/** Why a saved tab didn't open: refused by the URL rules, a file link without file access, or Chrome refused it. */
export type OpenFailure = 'blocked' | 'file-access' | 'error';

/**
 * Opens one saved tab in a new tab of the current window (a click on a tab item). Removes it from its group
 * unless `keep` is set or the group is locked. Returns whether it opened and, when it didn't, why, so the caller
 * can tell the user the tab was kept. A tab that no longer exists returns `{ opened: false }` with no reason.
 */
export async function openSavedTab(
  store: Store,
  tabId: Id,
  opts: { keep: boolean; background?: boolean },
): Promise<{ opened: boolean; reason?: OpenFailure }> {
  let found: { url: string; locked: boolean } | undefined;
  for (const g of Object.values(store.getState().groups)) {
    const t = g.tabs.find((x) => x.id === tabId);
    if (t) {
      found = { url: t.url, locked: !!g.locked };
      break;
    }
  }
  if (!found) return { opened: false };
  if (!isRestorable(found.url)) return { opened: false, reason: 'blocked' };
  if (isFileUrl(found.url) && !(await fileAccessAllowed())) return { opened: false, reason: 'file-access' };
  try {
    await chrome.tabs.create({ url: found.url, active: !opts.background });
  } catch (e) {
    console.warn('Tabula Rasa: could not open', found.url, e);
    return { opened: false, reason: 'error' };
  }
  await record(1);
  if (!opts.keep && !found.locked) await store.apply('Open tab', (s) => deleteTabs(s, [tabId]));
  return { opened: true };
}
