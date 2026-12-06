import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVING_TAB_IDS_KEY } from '../../core/history';
import { emptyState } from '../../core/model';
import { createFolder, createGroup } from '../../core/ops';
import { RULES_KEY } from '../../core/rules';
import { loadSettings } from '../../core/settings';
import { loadActivity } from '../../core/stats';
import { getStore, stateToKeys } from '../../core/store';
import { onActionClicked, onMessage, onNotificationClicked } from '../actions';
import { onMenuClicked } from '../menus';
import {
  closeSavedTabs,
  confirmIncognitoSave,
  dismissIncognitoSave,
  handleSaveMessage,
  isEligible,
  markSaving,
  pendingIncognitoSaves,
  saveByMode,
  saveTabs,
  selectTabs,
  splitByWindow,
  toSavedTab,
  type SaveMode,
} from '../save';
import { dashUrl, fake, libraryGroups, resetBackground, setSettings } from './helpers';

beforeEach(resetBackground);

/** 5 normal tabs, 1 pinned (index 0, active) and 2 in a native group. */
function standardWindow() {
  const win = fake()._openWindow([
    { url: 'https://pinned.com/', title: 'Pinned', pinned: true },
    { url: 'https://a.com/', title: 'A', favIconUrl: 'https://a.com/favicon.ico' },
    { url: 'https://b.com/', title: 'B' },
    { url: 'https://c.com/', title: 'C' },
    { url: 'https://d.com/', title: 'D' },
    { url: 'https://e.com/', title: 'E' },
    { url: 'https://g1.com/', title: 'G1' },
    { url: 'https://g2.com/', title: 'G2' },
  ]);
  const ids = fake()._tabs.filter((t) => t.windowId === win).map((t) => t.id!);
  fake()._addNativeGroup(win, [ids[6], ids[7]], 'Research', 'blue');
  return { win, ids };
}

const urlsOf = (tabs: chrome.tabs.Tab[]) => tabs.map((t) => t.url);

describe('acceptance 1.1: toolbar click saves the window', () => {
  it('saves 7 tabs into one group and leaves only the pinned tab and the dashboard open', async () => {
    await setSettings({ toolbarAction: 'save' });
    const { win } = standardWindow();
    const active = (await chrome.tabs.query({ active: true, windowId: win }))[0];
    await onActionClicked(active);
    const groups = await libraryGroups();
    expect(groups).toHaveLength(1);
    expect(groups[0].tabs).toHaveLength(7);
    expect(groups[0].title).toBeTruthy();
    const left = fake()._tabs.filter((t) => t.windowId === win);
    expect(left.map((t) => t.url).sort()).toEqual([dashUrl(), 'https://pinned.com/'].sort());
    // Acceptance 1.3: url, title, favicon and native group are kept.
    const a = groups[0].tabs.find((t) => t.url === 'https://a.com/')!;
    expect(a).toMatchObject({ title: 'A', favIconUrl: 'https://a.com/favicon.ico' });
    expect(groups[0].tabs.find((t) => t.url === 'https://g1.com/')!.nativeGroup).toMatchObject({ title: 'Research', color: 'blue' });
    expect(getStore().lastUndoLabel()).toBe('Save tabs');
    const activity = await loadActivity();
    expect(activity.allTime).toMatchObject({ saved: 7, closed: 7 });
  });
});

describe('selectTabs', () => {
  async function select(mode: SaveMode, tabIndex: number, patch: Partial<chrome.tabs.Tab> = {}) {
    const { win } = standardWindow();
    for (const t of fake()._tabs) if (t.windowId === win && patch.highlighted !== undefined) t.highlighted = false;
    const all = await chrome.tabs.query({ windowId: win });
    const tab = all[tabIndex];
    return selectTabs(mode, { tab });
  }

  it('implements each mode', async () => {
    expect(urlsOf(await select('tab', 0))).toEqual(['https://pinned.com/']);
    expect(urlsOf(await select('all', 0))).toHaveLength(7);
    expect(urlsOf(await select('all-except', 2))).not.toContain('https://b.com/');
    expect(urlsOf(await select('left', 3))).toEqual(['https://a.com/', 'https://b.com/']);
    expect(urlsOf(await select('right', 5))).toEqual(['https://g1.com/', 'https://g2.com/']);
    expect(urlsOf(await select('group', 6))).toEqual(['https://g1.com/', 'https://g2.com/']);
    expect(await select('group', 1)).toEqual([]);
    expect(urlsOf(await select('window', 1))).toHaveLength(8);
  });

  it('selected: highlighted tabs, or just the context tab', async () => {
    const { win } = standardWindow();
    const tabs = fake()._tabs.filter((t) => t.windowId === win);
    tabs[2].highlighted = true;
    tabs[3].highlighted = true;
    expect(urlsOf(await selectTabs('selected', { tab: tabs[2] }))).toEqual(['https://b.com/', 'https://c.com/']);
    tabs[3].highlighted = false;
    expect(urlsOf(await selectTabs('selected', { tab: tabs[0] }))).toEqual(['https://pinned.com/']);
  });

  it('all-windows covers every window', async () => {
    standardWindow();
    fake()._openWindow([{ url: 'https://w2.com/' }, { url: 'chrome://newtab/' }]);
    expect(urlsOf(await selectTabs('all-windows'))).toContain('https://w2.com/');
    expect(await selectTabs('all-windows')).toHaveLength(8);
  });

  it('respects includePinned and includeGrouped; window/group modes ignore them', async () => {
    standardWindow();
    await setSettings({ includePinned: true, includeGrouped: false });
    const all = await selectTabs('all');
    expect(urlsOf(all)).toContain('https://pinned.com/');
    expect(urlsOf(all)).not.toContain('https://g1.com/');
    expect(await selectTabs('window')).toHaveLength(8);
    const g = fake()._tabs.find((t) => t.url === 'https://g1.com/')!;
    expect(await selectTabs('group', { tab: g })).toHaveLength(2);
  });

  it("never selects Tabula Rasa's pages, the new tab page, empty tabs, or incognito tabs while the setting is off", async () => {
    fake()._openWindow([
      { url: dashUrl() },
      { url: 'chrome://newtab/' },
      { url: '' },
      { url: 'about:blank' },
      { url: 'https://x.com/', incognito: true },
      { url: 'https://ok.com/' },
    ]);
    expect(urlsOf(await selectTabs('window'))).toEqual(['https://ok.com/']);
    const s = await loadSettings();
    expect(isEligible({ url: dashUrl() } as chrome.tabs.Tab, s, 'single')).toBe(false);
  });

  it('defaults to the active tab of the focused window', async () => {
    standardWindow();
    expect(urlsOf(await selectTabs('tab'))).toEqual(['https://pinned.com/']);
    expect(await selectTabs('left')).toEqual([]);
  });
});

describe('saveTabs', () => {
  it('acceptance 1.4: duplicates are rejected unless saving a single tab explicitly', async () => {
    await setSettings({ rejectDuplicates: true, closeOnSave: false });
    await chrome.storage.local.set(stateToKeys(createGroup(emptyState(), { id: 'old', tabs: [{ id: 'x', url: 'https://a.com/', title: 'A' }] })));
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://new.com/' }, { url: 'https://new.com/' }]);
    const r = await saveByMode('all');
    expect(r).toMatchObject({ ok: true, saved: 1, duplicates: 2 });
    const a = fake()._tabs.find((t) => t.url === 'https://a.com/')!;
    const r2 = await saveByMode('tab', { tab: a });
    expect(r2).toMatchObject({ ok: true, saved: 1, duplicates: 0 });
    // Everything already saved: nothing added.
    const r3 = await saveByMode('all');
    expect(r3).toMatchObject({ ok: true, saved: 0, groupIds: [] });
    expect((await libraryGroups()).length).toBe(3);
  });

  it('acceptance 1.5: a failed write closes nothing and reports the error', async () => {
    standardWindow();
    const before = fake()._tabs.length;
    await getStore().load();
    (chrome.storage.local as unknown as { failNextSet: number }).failNextSet = 10;
    const r = await saveByMode('all');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/quota/i);
    expect(fake()._tabs.length).toBe(before);
    expect(fake()._notifications.at(-1)!.opts).toMatchObject({ title: "Couldn't save your tabs" });
    (chrome.storage.local as unknown as { failNextSet: number }).failNextSet = 0;
  });

  it('acceptance 1.6: excluded sites are not saved by "save all"; removing them restores normal behaviour', async () => {
    const { win } = standardWindow();
    const b = fake()._tabs.find((t) => t.url === 'https://b.com/')!;
    await onMenuClicked({ menuItemId: 'page:exclude-site', pageUrl: 'https://www.b.com/page', editable: false } as chrome.contextMenus.OnClickData, b);
    expect((await loadSettings()).excludedSites).toEqual(['b.com']);
    await setSettings({ closeOnSave: false, saveInBackground: true });
    expect(urlsOf(await selectTabs('all', { tab: b }))).not.toContain('https://b.com/');
    // Saving the excluded tab explicitly still works.
    expect(urlsOf(await selectTabs('tab', { tab: b }))).toEqual(['https://b.com/']);
    await setSettings({ excludedSites: [] });
    expect(urlsOf(await selectTabs('all', { tab: b }))).toContain('https://b.com/');
    expect(win).toBeGreaterThan(0);
  });

  it('acceptance 1.8: groups split by auto-sort rules land in their folders', async () => {
    let s = createFolder(emptyState(), { id: 'dev', name: 'Dev' });
    s = createFolder(s, { id: 'news', name: 'News' });
    await chrome.storage.local.set({
      ...stateToKeys(s),
      [RULES_KEY]: [
        { id: 'r1', match: 'domain', pattern: 'github.com', folderId: 'dev', tagId: 'tag-work', enabled: true },
        { id: 'r2', match: 'title', pattern: 'news', folderId: 'news', enabled: true },
        { id: 'r3', match: 'domain', pattern: 'x.com', folderId: 'gone', enabled: true },
      ],
    });
    fake()._openWindow([
      { url: 'https://github.com/a', title: 'Repo' },
      { url: 'https://site.com/', title: 'Daily News' },
      { url: 'https://gist.github.com/b', title: 'Gist' },
      { url: 'https://x.com/', title: 'Other' },
    ]);
    const r = await saveByMode('all', {}, { title: 'Morning' });
    expect(r.groupIds).toHaveLength(3);
    const groups = await libraryGroups();
    const byFolder = Object.fromEntries(groups.map((g) => [String(g.folderId), g]));
    expect(byFolder.dev.tabs.map((t) => t.url)).toEqual(['https://github.com/a', 'https://gist.github.com/b']);
    expect(byFolder.dev.tagIds).toEqual(['tag-work']);
    expect(byFolder.news.tabs).toHaveLength(1);
    expect(byFolder.null.tabs.map((t) => t.url)).toEqual(['https://x.com/']);
    expect(groups.every((g) => g.title === 'Morning')).toBe(true);
    expect(getStore().lastUndoLabel()).toBe('Save tabs');
    await getStore().undo();
    expect(await libraryGroups()).toHaveLength(0);
  });

  it('an explicit folder skips the rules', async () => {
    let s = createFolder(emptyState(), { id: 'dev', name: 'Dev' });
    s = createFolder(s, { id: 'pick', name: 'Pick' });
    await chrome.storage.local.set({ ...stateToKeys(s), [RULES_KEY]: [{ id: 'r', match: 'domain', pattern: 'github.com', folderId: 'dev', enabled: true }] });
    fake()._openWindow([{ url: 'https://github.com/' }]);
    await saveByMode('all', {}, { folderId: 'pick' });
    expect((await libraryGroups())[0].folderId).toBe('pick');
  });

  describe('one group per window', () => {
    it('makes a group per window in one undoable change, numbered from 1', async () => {
      await setSettings({ closeOnSave: false, saveInBackground: true });
      fake()._openWindow([{ url: 'https://a1.com/' }, { url: 'https://a2.com/' }]);
      fake()._openWindow([{ url: 'https://b1.com/' }]);
      const r = await saveByMode('all-windows', {}, { title: 'Trip' });
      expect(r.groupIds).toHaveLength(2);
      const groups = await libraryGroups();
      expect(groups.map((g) => g.title)).toEqual(['Trip – Window 1', 'Trip – Window 2']);
      expect(groups[0].tabs.map((t) => t.url)).toEqual(['https://a1.com/', 'https://a2.com/']);
      expect(groups[1].tabs.map((t) => t.url)).toEqual(['https://b1.com/']);
      expect(getStore().lastUndoLabel()).toBe('Save tabs');
      await getStore().undo();
      expect(await libraryGroups()).toHaveLength(0);
    });

    it('keeps the plain title for one window, and for several when the setting is off', async () => {
      await setSettings({ closeOnSave: false, saveInBackground: true });
      fake()._openWindow([{ url: 'https://a.com/' }]);
      await saveByMode('all-windows', {}, { title: 'One' });
      expect((await libraryGroups()).map((g) => g.title)).toEqual(['One']);

      await setSettings({ groupByWindow: false });
      fake()._openWindow([{ url: 'https://b.com/' }]);
      await saveByMode('all-windows', {}, { title: 'Off' });
      const off = (await libraryGroups()).filter((g) => g.title === 'Off');
      expect(off).toHaveLength(1);
      expect(off[0].tabs).toHaveLength(2);
    });

    it('uses the usual dated title when none is given', async () => {
      await setSettings({ closeOnSave: false, saveInBackground: true });
      fake()._openWindow([{ url: 'https://a.com/' }]);
      fake()._openWindow([{ url: 'https://b.com/' }]);
      await saveByMode('all-windows');
      const titles = (await libraryGroups()).map((g) => g.title);
      expect(titles).toHaveLength(2);
      expect(titles[0]).toMatch(/ – Window 1$/);
      expect(titles[1]).toMatch(/ – Window 2$/);
    });

    it('does not split a save into an existing group', async () => {
      await setSettings({ closeOnSave: false, saveInBackground: true });
      await chrome.storage.local.set(stateToKeys(createGroup(emptyState(), { id: 'target', title: 'Target', tabs: [] })));
      fake()._openWindow([{ url: 'https://a.com/' }]);
      fake()._openWindow([{ url: 'https://b.com/' }]);
      await saveByMode('all-windows', {}, { targetGroupId: 'target' });
      const groups = await libraryGroups();
      expect(groups).toHaveLength(1);
      expect(groups[0].tabs).toHaveLength(2);
    });

    it('applies auto-sort rules inside each window and counts only windows with saved tabs', async () => {
      await setSettings({ closeOnSave: false, saveInBackground: true });
      const s = createFolder(emptyState(), { id: 'dev', name: 'Dev' });
      await chrome.storage.local.set({
        ...stateToKeys(s),
        [RULES_KEY]: [{ id: 'r1', match: 'domain', pattern: 'github.com', folderId: 'dev', enabled: true }],
      });
      // This window has nothing eligible, so it must not take a number.
      fake()._openWindow([{ url: 'chrome://newtab/' }]);
      fake()._openWindow([{ url: 'https://github.com/a' }, { url: 'https://site.com/' }]);
      fake()._openWindow([{ url: 'https://github.com/b' }]);
      await saveByMode('all-windows', {}, { title: 'T' });
      const groups = await libraryGroups();
      expect(groups.map((g) => `${g.title}|${g.folderId}|${g.tabs.map((t) => t.url).join(',')}`)).toEqual([
        'T – Window 1|dev|https://github.com/a',
        'T – Window 1|null|https://site.com/',
        'T – Window 2|dev|https://github.com/b',
      ]);
    });

    it('saves a page open in two windows once, in the first window’s group', async () => {
      await setSettings({ closeOnSave: false, saveInBackground: true, rejectDuplicates: true });
      fake()._openWindow([{ url: 'https://same.com/' }, { url: 'https://a.com/' }]);
      fake()._openWindow([{ url: 'https://same.com/' }, { url: 'https://b.com/' }]);
      const r = await saveByMode('all-windows');
      expect(r).toMatchObject({ saved: 3, duplicates: 1 });
      const groups = await libraryGroups();
      expect(groups[0].tabs.map((t) => t.url)).toEqual(['https://same.com/', 'https://a.com/']);
      expect(groups[1].tabs.map((t) => t.url)).toEqual(['https://b.com/']);
    });

    it('splitByWindow keeps first-appearance order and groups tabs with no window together', () => {
      const mk = (windowId: number | undefined, url: string) => ({ tab: { windowId, url } as chrome.tabs.Tab });
      const out = splitByWindow([mk(2, 'a'), mk(1, 'b'), mk(2, 'c'), mk(undefined, 'd'), mk(undefined, 'e')]);
      expect(out.map((w) => w.map((i) => i.tab.url).join(''))).toEqual(['ac', 'b', 'de']);
      expect(splitByWindow([])).toEqual([]);
    });
  });

  it('marks tabs as saving before closing them', async () => {
    standardWindow();
    await setSettings({ saveInBackground: true });
    const removeSpy = vi.spyOn(chrome.tabs, 'remove');
    let markedAtRemove: unknown;
    removeSpy.mockImplementationOnce(async function (this: unknown, ids) {
      markedAtRemove = (await chrome.storage.session.get(SAVING_TAB_IDS_KEY))[SAVING_TAB_IDS_KEY];
      removeSpy.mockRestore();
      return chrome.tabs.remove(ids as number[]);
    });
    await saveByMode('all');
    expect(markedAtRemove).toHaveLength(7);
    // Background: no dashboard opened since the pinned tab keeps the window alive.
    expect(fake()._tabs.some((t) => t.url === dashUrl())).toBe(false);
  });

  it('keeps the window alive when closing all of its tabs in the background', async () => {
    const win = fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }]);
    await setSettings({ saveInBackground: true });
    await saveByMode('all');
    expect(fake()._windows.map((w) => w.id)).toEqual([win]);
    expect(fake()._tabs.map((t) => t.url)).toEqual([dashUrl()]);
  });

  it('does not close tabs when closeOnSave is off or close: false', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }]);
    await saveByMode('all', {}, { close: false, background: true });
    expect(fake()._tabs).toHaveLength(1);
    expect(await saveTabs([])).toMatchObject({ ok: true, saved: 0 });
  });

  it('shows a notification with an Open button that opens the dashboard', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://pin.com/', pinned: true }]);
    await setSettings({ showSaveNotification: true, saveInBackground: true });
    await saveByMode('all');
    const n = fake()._notifications.at(-1)!;
    expect(n.opts).toMatchObject({ message: 'Saved 1 tab.', buttons: [{ title: 'Open' }] });
    await onNotificationClicked('other');
    expect(fake()._tabs.some((t) => t.url === dashUrl())).toBe(false);
    await onNotificationClicked(n.id);
    expect(fake()._tabs.some((t) => t.url === dashUrl())).toBe(true);
  });

  it('reports a store load failure without closing anything', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }]);
    vi.spyOn(getStore(), 'load').mockRejectedValueOnce(new Error('broken'));
    const r = await saveByMode('all');
    expect(r).toMatchObject({ ok: false, error: 'broken' });
    expect(fake()._tabs).toHaveLength(1);
  });
});

describe('helpers for pages', () => {
  it('toSavedTab records pinned, group and drops huge data favicons', () => {
    const groups = new Map([[5, { id: 5, title: 'T', color: 'red' } as chrome.tabGroups.TabGroup]]);
    const t = toSavedTab({ url: 'https://a.com/', title: '', pinned: true, groupId: 5, favIconUrl: 'data:' + 'x'.repeat(5000) } as chrome.tabs.Tab, groups);
    expect(t).toMatchObject({ url: 'https://a.com/', title: 'https://a.com/', pinned: true, nativeGroup: { key: '5', title: 'T', color: 'red' } });
    expect(t.favIconUrl).toBeUndefined();
    const u = toSavedTab({ pendingUrl: 'https://p.com/', groupId: 9, favIconUrl: 'data:small' } as chrome.tabs.Tab);
    expect(u).toMatchObject({ url: 'https://p.com/', favIconUrl: 'data:small', nativeGroup: { key: '9', title: '', color: 'grey' } });
    expect(u.pinned).toBeUndefined();
  });

  it('markSaving and closeSavedTabs', async () => {
    const win = fake()._openWindow([{ url: 'https://a.com/' }]);
    const id = fake()._tabs[0].id!;
    await markSaving([42]);
    await closeSavedTabs([id, id]);
    expect((await chrome.storage.session.get(SAVING_TAB_IDS_KEY))[SAVING_TAB_IDS_KEY]).toEqual([42, id]);
    expect(fake()._windows.map((w) => w.id)).toEqual([win]);
    await closeSavedTabs([]);
  });

  it('closeSavedTabs unmarks tabs that failed to close', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }]);
    const id = fake()._tabs[0].id!;
    vi.spyOn(chrome.tabs, 'remove').mockRejectedValueOnce(new Error('nope'));
    await closeSavedTabs([id]);
    expect((await chrome.storage.session.get(SAVING_TAB_IDS_KEY))[SAVING_TAB_IDS_KEY]).toEqual([]);
  });
});

describe('page messages', () => {
  it('saves via { type: "save", mode, tabId } and answers asynchronously', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }]);
    await setSettings({ saveInBackground: true });
    const b = fake()._tabs[1];
    const response = await new Promise<unknown>((resolve) => {
      expect(onMessage({ type: 'save', mode: 'tab', tabId: b.id }, {}, resolve)).toBe(true);
    });
    expect(response).toMatchObject({ ok: true, groupIds: [expect.any(String)] });
    expect(await handleSaveMessage({ type: 'save', mode: 'tab', tabId: 12345 })).toMatchObject({ ok: false });
    expect(onMessage({ type: 'save', mode: 'bogus' }, {}, () => undefined)).toBe(false);
    expect(onMessage(null, {}, () => undefined)).toBe(false);
  });

  it('reports failures in the response', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }]);
    await getStore().load();
    (chrome.storage.local as unknown as { failNextSet: number }).failNextSet = 10;
    const r = await handleSaveMessage({ type: 'save', mode: 'all', title: 'T', folderId: null });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
    (chrome.storage.local as unknown as { failNextSet: number }).failNextSet = 0;
  });
});

describe('saving incognito tabs', () => {
  /** Tab urls still open, in order. */
  const openUrls = () => fake()._tabs.map((t) => t.url);
  /** The waiting questions kept in session storage. */
  const heldKeys = async () => Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith('tr-incognito:'));
  /** One normal tab, two incognito tabs. */
  const mixedWindow = () =>
    fake()._openWindow([{ url: 'https://n.example/' }, { url: 'https://i1.example/', incognito: true }, { url: 'https://i2.example/', incognito: true }]);

  it('off: leaves incognito tabs alone and asks nothing', async () => {
    await setSettings({ saveInBackground: true });
    mixedWindow();
    const r = await saveByMode('all');
    expect(r.saved).toBe(1);
    expect(openUrls()).toEqual(['https://i1.example/', 'https://i2.example/']);
    expect(fake()._notifications).toHaveLength(0);
    expect(fake().action._badge.text).toBe('');
  });

  it('auto: saves them in their own "Incognito – " group, closes them, and keeps the other tabs in their usual group', async () => {
    await setSettings({ incognitoSaving: 'auto', saveInBackground: true });
    mixedWindow();
    const r = await saveByMode('all');
    expect(r.saved).toBe(3);
    const groups = await libraryGroups();
    const incognito = groups.find((g) => g.title.startsWith('Incognito – '))!;
    expect(incognito.tabs.map((t) => t.url)).toEqual(['https://i1.example/', 'https://i2.example/']);
    expect(groups.find((g) => g !== incognito)!.tabs.map((t) => t.url)).toEqual(['https://n.example/']);
    expect(openUrls().some((u) => u?.includes('.example/'))).toBe(false);
  });

  it('auto: puts the incognito group in the chosen folder, and auto-sort rules do not pull its tabs out', async () => {
    await chrome.storage.local.set({
      ...stateToKeys(createFolder(createFolder(emptyState(), { id: 'f1', name: 'F' }), { id: 'dev', name: 'Dev' })),
      [RULES_KEY]: [{ id: 'r', match: 'domain', pattern: 'i1.example', folderId: 'dev', enabled: true }],
    });
    await setSettings({ incognitoSaving: 'auto', saveInBackground: true });
    mixedWindow();
    await saveTabs(await selectTabs('all-windows'), { incognito: 'auto', folderId: 'f1' });
    const incognito = (await libraryGroups()).find((g) => g.title.startsWith('Incognito – '))!;
    expect(incognito.folderId).toBe('f1');
    expect(incognito.tabs.map((t) => t.url)).toContain('https://i1.example/');
  });

  it('ask: saves and closes the normal tabs, keeps incognito ones open, and asks with two buttons', async () => {
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    mixedWindow();
    const r = await saveByMode('all');
    expect(r.saved).toBe(1);
    expect(await libraryGroups()).toHaveLength(1);
    expect(openUrls()).toEqual(['https://i1.example/', 'https://i2.example/']);
    const n = fake()._notifications.at(-1)!;
    expect((n.opts as { buttons: { title: string }[] }).buttons.map((b) => b.title)).toEqual(['Save them', 'Leave open']);
    expect(await heldKeys()).toEqual([n.id]);
    expect(await pendingIncognitoSaves()).toEqual([{ id: n.id, count: 2 }]);
  });

  it('ask: a selection of only incognito tabs asks at once and saves nothing', async () => {
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    fake()._openWindow([{ url: 'https://i1.example/', incognito: true }]);
    const r = await saveByMode('all');
    expect(r.saved).toBe(0);
    expect(await libraryGroups()).toHaveLength(0);
    expect(fake()._notifications).toHaveLength(1);
    expect(openUrls()).toEqual(['https://i1.example/']);
  });

  it('confirming saves the tabs still open into an Incognito group and closes them, skipping one closed since', async () => {
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    mixedWindow();
    await saveByMode('all');
    const id = fake()._notifications.at(-1)!.id;
    fake()._tabs.splice(fake()._tabs.findIndex((t) => t.url === 'https://i2.example/'), 1);
    const r = await confirmIncognitoSave(id);
    expect(r?.saved).toBe(1);
    const g = (await libraryGroups()).find((x) => x.title.startsWith('Incognito – '))!;
    expect(g.tabs.map((t) => t.url)).toEqual(['https://i1.example/']);
    expect(openUrls()).not.toContain('https://i1.example/');
    expect(await heldKeys()).toEqual([]);
    expect(fake()._clearedNotifications).toContain(id);
    // A second answer to the same question does nothing.
    expect(await confirmIncognitoSave(id)).toBeUndefined();
  });

  it('dismissing leaves the tabs open, saves nothing, and forgets the question', async () => {
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    mixedWindow();
    await saveByMode('all');
    await dismissIncognitoSave(fake()._notifications.at(-1)!.id);
    expect(openUrls()).toEqual(['https://i1.example/', 'https://i2.example/']);
    expect(await libraryGroups()).toHaveLength(1);
    expect(await heldKeys()).toEqual([]);
    expect(fake().action._badge.text).toBe('');
  });

  it('with notifications blocked, ask shows the badge and opens the dashboard; answering clears the badge', async () => {
    fake()._notificationPermission = 'denied';
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    mixedWindow();
    await saveByMode('all');
    expect(fake()._notifications).toHaveLength(0);
    expect(fake().action._badge).toMatchObject({ text: '!', title: '2 incognito tabs waiting' });
    expect(fake()._tabs.some((t) => t.url === dashUrl())).toBe(true);
    const [{ id }] = await pendingIncognitoSaves();
    await dismissIncognitoSave(id);
    expect(fake().action._badge.text).toBe('');
  });

  it('a click on the notification leaves the tabs open; only the first button saves', async () => {
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    mixedWindow();
    await saveByMode('all');
    const id = fake()._notifications.at(-1)!.id;
    await onNotificationClicked(id);
    expect(openUrls()).toEqual(['https://i1.example/', 'https://i2.example/']);
    expect(await heldKeys()).toEqual([]);
    await saveByMode('all');
    const second = fake()._notifications.at(-1)!.id;
    await onNotificationClicked(second, 1);
    expect(openUrls()).toEqual(['https://i1.example/', 'https://i2.example/']);
    await saveByMode('all');
    await onNotificationClicked(fake()._notifications.at(-1)!.id, 0);
    expect(openUrls().some((u) => u?.includes('i1.example'))).toBe(false);
  });

  it('drops a waiting question once all of its tabs are gone', async () => {
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    mixedWindow();
    await saveByMode('all');
    fake()._tabs.length = 0;
    expect(await pendingIncognitoSaves()).toEqual([]);
    expect(await heldKeys()).toEqual([]);
  });
});
