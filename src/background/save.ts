/**
 * Saving browser tabs into the library (REQ-1). No side effects at import time: the dashboard imports this too.
 */
import { markTabsSaving, unmarkTabsSaving } from '../core/history';
import { newId, type Id, type LibraryState, type SavedTab, type TabGroupColor } from '../core/model';
import { addTabsToGroup, createGroup, defaultGroupTitle } from '../core/ops';
import { isOwnPage } from '../core/restore';
import { bucketByRules, loadRules } from '../core/rules';
import { isExcluded, loadSettings, type IncognitoSaving, type Settings } from '../core/settings';
import { recordActivity } from '../core/stats';
import type { Store } from '../core/store';
import {
  errorMessage,
  FAILED_NOTIFICATION_PREFIX,
  INCOGNITO_NOTIFICATION_PREFIX,
  loadedStore,
  notify,
  openDashboard,
  SAVED_NOTIFICATION_PREFIX,
} from './common';

export type SaveMode = 'all' | 'tab' | 'selected' | 'all-except' | 'left' | 'right' | 'group' | 'window' | 'all-windows';
export const SAVE_MODES: SaveMode[] = ['tab', 'selected', 'all', 'all-except', 'left', 'right', 'group', 'window', 'all-windows'];

export interface SelectContext {
  /** The tab the action was invoked on (context-menu tab, active tab). Defaults to the focused window's active tab. */
  tab?: chrome.tabs.Tab;
  settings?: Settings;
}

const NEW_TAB_URLS = /^(chrome|edge|brave):\/\/(newtab|new-tab-page)\/?$|^about:(blank|newtab)$/i;

export const tabUrl = (t: chrome.tabs.Tab) => t.url || t.pendingUrl || '';

/**
 * Tabs that are never saved: Tabula Rasa's own pages, the new tab page, empty tabs and, unless the caller says
 * otherwise, incognito tabs. Only manual saves pass `includeIncognito` (from the incognitoSaving setting); agent
 * saves, history and backups call this without it, so they keep skipping incognito tabs whatever the setting is.
 */
export function isNeverSaved(t: chrome.tabs.Tab, includeIncognito = false): boolean {
  const url = tabUrl(t);
  return !url || NEW_TAB_URLS.test(url) || isOwnPage(url) || (!includeIncognito && !!t.incognito);
}

/**
 * Whether a tab is saved by a bulk action. `force` (explicit single tab, 'window', 'group') includes pinned and
 * grouped tabs regardless of settings; 'single' also ignores the excluded-sites list.
 */
export function isEligible(t: chrome.tabs.Tab, settings: Settings, force: 'none' | 'pinned-grouped' | 'single' = 'none'): boolean {
  if (isNeverSaved(t, settings.incognitoSaving !== 'off')) return false;
  if (force === 'single') return true;
  if (isExcluded(tabUrl(t), settings.excludedSites)) return false;
  if (force === 'pinned-grouped') return true;
  if (t.pinned && !settings.includePinned) return false;
  if ((t.groupId ?? -1) !== -1 && !settings.includeGrouped) return false;
  return true;
}

async function contextTab(ctx: SelectContext): Promise<chrome.tabs.Tab | undefined> {
  if (ctx.tab) return ctx.tab;
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return active;
}

async function windowTabs(windowId: number | undefined): Promise<chrome.tabs.Tab[]> {
  const tabs = windowId === undefined ? await chrome.tabs.query({ lastFocusedWindow: true }) : await chrome.tabs.query({ windowId });
  return tabs.sort((a, b) => a.index - b.index);
}

/** Picks the tabs a save action covers (REQ-1.0.3). */
export async function selectTabs(mode: SaveMode, ctx: SelectContext = {}): Promise<chrome.tabs.Tab[]> {
  const settings = ctx.settings ?? (await loadSettings());
  const tab = await contextTab(ctx);
  const ok = (t: chrome.tabs.Tab) => isEligible(t, settings);
  switch (mode) {
    case 'tab':
      return tab && isEligible(tab, settings, 'single') ? [tab] : [];
    case 'all-windows': {
      const wins = await chrome.windows.getAll({ populate: true });
      return wins
        .filter((w) => !w.type || w.type === 'normal')
        .flatMap((w) => (w.tabs ?? []).sort((a, b) => a.index - b.index))
        .filter(ok);
    }
  }
  const all = await windowTabs(tab?.windowId);
  switch (mode) {
    case 'all':
      return all.filter(ok);
    case 'selected': {
      const hl = all.filter((t) => t.highlighted);
      if (hl.length <= 1) return tab && isEligible(tab, settings, 'single') ? [tab] : [];
      return hl.filter(ok);
    }
    case 'all-except':
      return all.filter((t) => t.id !== tab?.id && ok(t));
    case 'left':
      return tab ? all.filter((t) => t.index < tab.index && ok(t)) : [];
    case 'right':
      return tab ? all.filter((t) => t.index > tab.index && ok(t)) : [];
    case 'group': {
      const gid = tab?.groupId ?? -1;
      if (gid === -1) return [];
      return all.filter((t) => t.groupId === gid && isEligible(t, settings, 'pinned-grouped'));
    }
    case 'window':
      return all.filter((t) => isEligible(t, settings, 'pinned-grouped'));
  }
  return [];
}

/** Native tab group info for the given tabs, by group id. */
export async function nativeGroupInfo(tabs: chrome.tabs.Tab[]): Promise<Map<number, chrome.tabGroups.TabGroup>> {
  const out = new Map<number, chrome.tabGroups.TabGroup>();
  const ids = new Set(tabs.map((t) => t.groupId ?? -1).filter((g) => g !== -1));
  for (const id of ids) {
    try {
      out.set(id, await chrome.tabGroups.get(id));
    } catch {
      /* group gone */
    }
  }
  return out;
}

const MAX_FAVICON_DATA_URL = 4096;

/** Builds the SavedTab record for a browser tab (REQ-1.0.4). */
export function toSavedTab(tab: chrome.tabs.Tab, groupInfo?: Map<number, chrome.tabGroups.TabGroup>): SavedTab {
  const url = tabUrl(tab);
  const saved: SavedTab = { id: newId(), url, title: tab.title || url };
  const fav = tab.favIconUrl;
  if (fav && !(fav.startsWith('data:') && fav.length > MAX_FAVICON_DATA_URL)) saved.favIconUrl = fav;
  if (tab.pinned) saved.pinned = true;
  const gid = tab.groupId ?? -1;
  if (gid !== -1) {
    const g = groupInfo?.get(gid);
    saved.nativeGroup = { key: String(gid), title: g?.title ?? '', color: ((g?.color as TabGroupColor) ?? 'grey') as TabGroupColor };
  }
  return saved;
}

/** Adds browser tab ids to the session `savingTabIds` set so history ignores their closing. */
export function markSaving(tabIds: number[]): Promise<void> {
  return markTabsSaving(tabIds);
}

/**
 * Closes tabs that were just saved: marks them first (history ignores them), and if they are every tab of the
 * last remaining window, opens the dashboard there first so the window survives.
 */
export async function closeSavedTabs(tabIds: number[]): Promise<void> {
  const ids = [...new Set(tabIds)];
  if (!ids.length) return;
  await markSaving(ids);
  try {
    const closing = new Set(ids);
    const wins = await chrome.windows.getAll({ populate: true });
    const normal = wins.filter((w) => !w.type || w.type === 'normal');
    const survivors = normal.filter((w) => (w.tabs ?? []).some((t) => t.id !== undefined && !closing.has(t.id)));
    if (!survivors.length) {
      const target = normal.find((w) => w.focused) ?? normal[0];
      if (target?.id !== undefined) await openDashboard(undefined, { windowId: target.id });
    }
  } catch (e) {
    console.warn('Tabula Rasa: could not check windows before closing', e);
  }
  try {
    await chrome.tabs.remove(ids);
  } catch (e) {
    console.warn('Tabula Rasa: could not close some tabs', e);
    // Forget ids of tabs that are still open so their later closing is recorded normally.
    try {
      const open = new Set((await chrome.tabs.query({})).map((t) => t.id));
      await unmarkTabsSaving(ids.filter((id) => open.has(id)));
    } catch {
      /* ignore */
    }
  }
}

export interface SaveOptions {
  /** A single tab saved explicitly: never rejected as a duplicate. */
  explicitSingle?: boolean;
  title?: string;
  /** Destination folder. When given, auto-sort rules are not applied. */
  folderId?: Id | null;
  /** Close the browser tabs after saving (default: the closeOnSave setting). */
  close?: boolean;
  settings?: Settings;
  /** Overrides saveInBackground for this save (e.g. saves started from the dashboard). */
  background?: boolean;
  now?: number;
  /** Add the tabs to the end of this existing group instead of creating groups. `title` and auto-sort rules don't apply. */
  targetGroupId?: Id;
  /** The store checked for duplicates and written to. Defaults to the service worker's store. */
  store?: Store;
  /**
   * Writes the save in place of `store.apply`, so a caller can route it through its own pipeline (agent saves take a
   * snapshot first and roll back on failure). `tabs` is how many tabs the update adds and `groups` how many groups it
   * creates. Throwing means nothing was saved, and then no tab is closed.
   */
  commit?: (label: string, update: (s: LibraryState) => LibraryState, added: { groups: number; tabs: number }) => Promise<void>;
  /** No notifications and no dashboard: the caller reports the outcome itself (agent saves). */
  quiet?: boolean;
  /** When every tab turns out to be a duplicate, return without closing anything instead of closing them. */
  requireSaved?: boolean;
  /**
   * What to do with incognito tabs in the selection: `'auto'` saves them with the others, into their own group. Only
   * manual saves pass this (from the incognitoSaving setting); left out, incognito tabs are dropped, as agent saves need.
   */
  incognito?: IncognitoSaving;
}

export interface SaveResult {
  ok: boolean;
  groupIds: Id[];
  /** Tabs written to the library. */
  saved: number;
  /** Tabs skipped as duplicates. */
  duplicates: number;
  /** Browser ids of the tabs skipped as duplicates. */
  duplicateTabIds: number[];
  error?: string;
}

// ---------------- Incognito tabs held back for a yes/no (incognitoSaving: 'ask') ----------------

/** What is kept, per question, in session storage: the held-back tabs and how the save that held them was set up. */
export interface HeldIncognito {
  tabIds: number[];
  folderId?: Id | null;
  targetGroupId?: Id;
  close?: boolean;
  title?: string;
}

/** One waiting question, as the banner and the badge see it. */
export interface PendingIncognito {
  id: string;
  /** Held-back tabs that are still open. */
  count: number;
}

/**
 * Lists the questions still waiting for an answer. Held-back tabs that were closed in the meantime are dropped, and a
 * question with none left is removed, so the count shown to the user is the number of tabs a "Save them" would save.
 * Session storage is used so a question never outlives the browser session: after a restart the tabs are gone anyway.
 */
export async function pendingIncognitoSaves(): Promise<PendingIncognito[]> {
  const all = await chrome.storage.session.get(null);
  const entries = Object.entries(all).filter(([k]) => k.startsWith(INCOGNITO_NOTIFICATION_PREFIX));
  if (!entries.length) return [];
  const open = new Set((await chrome.tabs.query({})).filter((t) => t.incognito).map((t) => t.id));
  const out: PendingIncognito[] = [];
  const gone: string[] = [];
  for (const [id, value] of entries) {
    const held = value as HeldIncognito;
    const count = held.tabIds.filter((tabId) => open.has(tabId)).length;
    if (count) out.push({ id, count });
    else gone.push(id);
  }
  if (gone.length) await chrome.storage.session.remove(gone);
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Shows "!" on the toolbar icon, with a tooltip, while a question is waiting, and clears it otherwise. It is the
 * signal that still works when notifications are blocked in Chrome or Windows.
 */
export async function updateIncognitoBadge(): Promise<void> {
  try {
    const waiting = (await pendingIncognitoSaves()).reduce((n, p) => n + p.count, 0);
    await chrome.action.setBadgeText({ text: waiting ? '!' : '' });
    if (waiting) await chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
    await chrome.action.setTitle({
      title: waiting ? `${waiting} incognito ${waiting === 1 ? 'tab' : 'tabs'} waiting` : actionTitle(),
    });
  } catch (e) {
    console.warn('Tabula Rasa: could not update the toolbar badge', e);
  }
}

/**
 * Asks the user what to do with incognito tabs that were held back. When notifications are allowed it shows one
 * with "Save them" and "Leave open". When they are blocked it relies on the toolbar badge and brings the dashboard
 * forward, where the banner asks the same question: the user has just pressed save, so a tab opening is expected.
 * Either way the banner has the question too, and ignoring all of it leaves the tabs open.
 */
export async function askIncognito(id: string, count: number): Promise<void> {
  await updateIncognitoBadge();
  let level: string = 'denied';
  try {
    level = await chrome.notifications.getPermissionLevel();
  } catch {
    /* treat an unreadable level as blocked, the safer way to be heard */
  }
  if (level === 'granted') {
    await notify(
      id,
      count === 1 ? "1 incognito tab wasn't saved" : `${count} incognito tabs weren't saved`,
      'Incognito tabs are only saved when you say so, and then they are kept permanently.',
      [{ title: 'Save them' }, { title: 'Leave open' }],
    );
    return;
  }
  try {
    await openDashboard();
  } catch (e) {
    console.warn('Tabula Rasa: could not open the dashboard for the incognito question', e);
  }
}

/** Reads and removes a waiting question, so an answer can only be acted on once. */
async function takeHeld(id: string): Promise<HeldIncognito | undefined> {
  if (!id.startsWith(INCOGNITO_NOTIFICATION_PREFIX)) return undefined;
  const held = (await chrome.storage.session.get(id))[id] as HeldIncognito | undefined;
  await chrome.storage.session.remove(id);
  return held;
}

/** Clears the notification for a question that has been answered; it may already be gone. */
async function clearNotification(id: string): Promise<void> {
  try {
    await chrome.notifications.clear(id);
  } catch {
    /* ignore */
  }
}

/**
 * "Save them": saves the held-back incognito tabs that are still open (and still incognito), with the options of
 * the save that held them, into their own group, and closes them when that save would have closed tabs. Tabs
 * closed since are skipped, so a late answer can't save something the user already got rid of.
 */
export async function confirmIncognitoSave(id: string): Promise<SaveResult | undefined> {
  const held = await takeHeld(id);
  await clearNotification(id);
  try {
    if (!held) return undefined;
    const open = await chrome.tabs.query({});
    const tabs = open.filter((t) => t.id !== undefined && held.tabIds.includes(t.id) && t.incognito);
    if (!tabs.length) return undefined;
    const opts: SaveOptions = { incognito: 'auto' };
    if (held.folderId !== undefined) opts.folderId = held.folderId;
    if (held.targetGroupId !== undefined) opts.targetGroupId = held.targetGroupId;
    if (held.close !== undefined) opts.close = held.close;
    if (held.title !== undefined) opts.title = held.title;
    return await saveTabs(tabs, opts);
  } finally {
    await updateIncognitoBadge();
  }
}

/** "Leave open" (or a click on the notification): forgets the question and touches nothing. */
export async function dismissIncognitoSave(id: string): Promise<void> {
  await takeHeld(id);
  await clearNotification(id);
  await updateIncognitoBadge();
}

/** The toolbar button's normal tooltip, restored when nothing is waiting. */
function actionTitle(): string {
  try {
    return chrome.i18n.getMessage('actionTitle') || 'Tabula Rasa';
  } catch {
    return 'Tabula Rasa';
  }
}

/**
 * Splits kept tabs by the window they came from, in order of first appearance, so a save that spans several windows
 * can give each window its own group. Tabs that don't report a window (rare, but the API allows it) stay together
 * as one more window rather than being lost or scattered.
 */
export function splitByWindow<T extends { tab: chrome.tabs.Tab }>(items: T[]): T[][] {
  const byWindow = new Map<number | undefined, T[]>();
  for (const item of items) {
    const key = item.tab.windowId;
    const list = byWindow.get(key);
    if (list) list.push(item);
    else byWindow.set(key, [item]);
  }
  return [...byWindow.values()];
}

/**
 * Saves browser tabs into new group(s), one per auto-sort destination, as one undoable change ("Save tabs").
 * Tabs are closed only after the write is confirmed; if it fails nothing is closed and the user is notified.
 */
export async function saveTabs(tabs: chrome.tabs.Tab[], opts: SaveOptions = {}): Promise<SaveResult> {
  const settings = opts.settings ?? (await loadSettings());
  const now = opts.now ?? Date.now();
  const source = tabs.filter((t) => !isNeverSaved(t, opts.incognito === 'auto'));
  // 'ask': incognito tabs wait for the user's answer once the others are saved, instead of being saved with them.
  const held = opts.incognito === 'ask' ? tabs.filter((t) => !!t.incognito && !isNeverSaved(t, true)) : [];
  if (!source.length) {
    await holdIncognito();
    return { ok: true, groupIds: [], saved: 0, duplicates: 0, duplicateTabIds: [] };
  }

  let store: Store;
  try {
    store = opts.store ?? (await loadedStore());
  } catch (e) {
    return fail(e);
  }

  const groupInfo = await nativeGroupInfo(source);
  const keep: { tab: chrome.tabs.Tab; saved: SavedTab }[] = [];
  const duplicateTabIds: number[] = [];
  let duplicates = 0;
  const seen = new Set<string>();
  if (settings.rejectDuplicates && !opts.explicitSingle) {
    for (const g of Object.values(store.getState().groups)) for (const t of g.tabs) seen.add(t.url);
  }
  for (const tab of source) {
    const saved = toSavedTab(tab, groupInfo);
    if (settings.rejectDuplicates && !opts.explicitSingle) {
      if (seen.has(saved.url)) {
        duplicates++;
        if (tab.id !== undefined) duplicateTabIds.push(tab.id);
        continue;
      }
      seen.add(saved.url);
    }
    keep.push({ tab, saved });
  }

  if (!keep.length && opts.requireSaved) return { ok: true, groupIds: [], saved: 0, duplicates, duplicateTabIds };

  const groupIds: Id[] = [];
  if (keep.length) {
    const savedTabs = keep.map((k) => k.saved);
    let update: (s: LibraryState) => LibraryState;
    let created: Id[];
    if (opts.targetGroupId !== undefined) {
      const target = opts.targetGroupId;
      update = (s) => addTabsToGroup(s, target, savedTabs);
      created = [];
      groupIds.push(target);
    } else {
      const rules = opts.folderId === undefined ? await loadRules() : [];
      const state = store.getState();
      const baseTitle = opts.title ?? defaultGroupTitle(new Date(now));
      // One slice per window when the save spans several and the setting is on; otherwise a single slice, which
      // keeps the plain title. Auto-sort runs inside each slice so a window's groups stay together.
      const normalKeep = keep.filter((k) => !k.tab.incognito);
      const incognitoKeep = keep.filter((k) => !!k.tab.incognito);
      const slices = !normalKeep.length ? [] : settings.groupByWindow ? splitByWindow(normalKeep) : [normalKeep];
      const plan = slices.flatMap((slice, i) => {
        const title = slices.length > 1 ? `${baseTitle} – Window ${i + 1}` : baseTitle;
        const buckets = bucketByRules(
          slice.map((k) => k.saved),
          rules,
          (id) => !!state.folders[id],
          opts.folderId ?? null,
        );
        return buckets.map((b) => ({ id: newId(), bucket: b, title }));
      });
      // Incognito tabs get a group of their own, easy to find and delete, and skip the auto-sort rules and the
      // per-window split: where they came from is the point, not which window they were in.
      if (incognitoKeep.length) {
        const bucket = { folderId: opts.folderId ?? null, tabs: incognitoKeep.map((k) => k.saved), tagId: undefined };
        plan.push({ id: newId(), bucket, title: `Incognito – ${baseTitle}` });
      }
      update = (s) =>
        plan.reduce(
          (acc, { id, bucket, title }) =>
            createGroup(acc, {
              id,
              title,
              folderId: bucket.folderId && acc.folders[bucket.folderId] ? bucket.folderId : null,
              tabs: bucket.tabs,
              tagIds: bucket.tagId ? [bucket.tagId] : [],
              createdAt: now,
            }),
          s,
        );
      created = plan.map((p) => p.id);
    }
    try {
      if (opts.commit) await opts.commit('Save tabs', update, { groups: created.length, tabs: savedTabs.length });
      else await store.apply('Save tabs', update);
    } catch (e) {
      return fail(e);
    }
    groupIds.push(...created);
    try {
      await recordActivity('saved', keep.length, now);
    } catch (e) {
      console.warn('Tabula Rasa: could not record activity', e);
    }
  }

  const shouldClose = opts.close ?? settings.closeOnSave;
  const background = opts.quiet || (opts.background ?? settings.saveInBackground);
  // Duplicates are already in the library, so they close too.
  const toClose = shouldClose ? source.map((t) => t.id).filter((id): id is number => id !== undefined) : [];
  if (!background) {
    try {
      await openDashboard();
    } catch (e) {
      console.warn('Tabula Rasa: could not open the dashboard', e);
    }
  }
  if (toClose.length) {
    await closeSavedTabs(toClose);
    try {
      await recordActivity('closed', toClose.length, now);
    } catch {
      /* ignore */
    }
  }
  if (settings.showSaveNotification && keep.length && !opts.quiet) {
    const n = keep.length;
    await notify(SAVED_NOTIFICATION_PREFIX + now, 'Tabula Rasa', n === 1 ? 'Saved 1 tab.' : `Saved ${n} tabs.`, [{ title: 'Open' }]);
  }
  await holdIncognito();
  return { ok: true, groupIds, saved: keep.length, duplicates, duplicateTabIds };

  /**
   * Remembers the held-back incognito tabs, with how this save was set up, and asks the user about them. Nothing is
   * saved or closed here: an ignored question leaves the tabs open.
   */
  async function holdIncognito(): Promise<void> {
    const tabIds = held.map((t) => t.id).filter((id): id is number => id !== undefined);
    if (!tabIds.length || opts.quiet) return;
    const id = INCOGNITO_NOTIFICATION_PREFIX + now;
    const entry: HeldIncognito = { tabIds, folderId: opts.folderId, targetGroupId: opts.targetGroupId, close: opts.close, title: opts.title };
    try {
      await chrome.storage.session.set({ [id]: entry });
      await askIncognito(id, tabIds.length);
    } catch (e) {
      console.warn('Tabula Rasa: could not ask about incognito tabs', e);
    }
  }

  async function fail(e: unknown): Promise<SaveResult> {
    if (!opts.quiet) {
      console.error('Tabula Rasa: save failed', e);
      await notify(FAILED_NOTIFICATION_PREFIX + now, "Couldn't save your tabs", 'Your tabs were left open. Please try again.');
    }
    return { ok: false, groupIds: [], saved: 0, duplicates: 0, duplicateTabIds: [], error: errorMessage(e) };
  }
}

/** Selects and saves in one step (toolbar, shortcut, context menu, page messages). */
export async function saveByMode(mode: SaveMode, ctx: SelectContext = {}, opts: Omit<SaveOptions, 'explicitSingle'> = {}): Promise<SaveResult> {
  const settings = ctx.settings ?? opts.settings ?? (await loadSettings());
  const tabs = await selectTabs(mode, { ...ctx, settings });
  // Every manual save goes through here, so this one line is what makes the incognitoSaving setting apply to the
  // toolbar, shortcut, menus, popup and dashboard. A caller can still override it with its own `incognito`.
  return saveTabs(tabs, { incognito: settings.incognitoSaving, ...opts, settings, explicitSingle: mode === 'tab' || (mode === 'selected' && tabs.length === 1) });
}

export interface SaveMessage {
  type: 'save';
  mode: SaveMode;
  tabId?: number;
  title?: string;
  folderId?: Id | null;
}

export function isSaveMessage(m: unknown): m is SaveMessage {
  return !!m && typeof m === 'object' && (m as SaveMessage).type === 'save' && SAVE_MODES.includes((m as SaveMessage).mode);
}

/** Handles `{ type: 'save', mode, tabId? }` from extension pages. */
export async function handleSaveMessage(msg: SaveMessage): Promise<{ ok: boolean; groupIds?: Id[]; error?: string }> {
  try {
    let tab: chrome.tabs.Tab | undefined;
    if (msg.tabId !== undefined) tab = await chrome.tabs.get(msg.tabId);
    const opts: Omit<SaveOptions, 'explicitSingle'> = {};
    if (msg.title !== undefined) opts.title = msg.title;
    if (msg.folderId !== undefined) opts.folderId = msg.folderId;
    const r = await saveByMode(msg.mode, { tab }, opts);
    return r.ok ? { ok: true, groupIds: r.groupIds } : { ok: false, error: r.error };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
