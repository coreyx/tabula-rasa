import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChromeFake } from '../../../test/chrome-fake';
import { emptyState, type SavedTab } from '../model';
import { createGroup, setGroupFlag } from '../ops';
import { BROWSER_DEBUG_HOSTS, fileAccessAllowed, isFileUrl, isOwnPage, isRestorable, openSavedTab, restoreGroup, restoreTabs } from '../restore';
import { loadActivity } from '../stats';
import { stateToKeys, Store } from '../store';

const fake = () => chrome as unknown as ChromeFake;
const dash = () => chrome.runtime.getURL('dashboard.html');

let n = 0;
const st = (url: string, extra: Partial<SavedTab> = {}): SavedTab => ({ id: 's' + ++n, url, title: url, ...extra });

async function storeWith(tabs: SavedTab[], opts: { locked?: boolean } = {}) {
  let s = createGroup(emptyState(), { id: 'g', title: 'My group', tabs });
  if (opts.locked) s = setGroupFlag(s, ['g'], 'locked', true);
  await chrome.storage.local.set(stateToKeys(s));
  const store = new Store();
  await store.load();
  return store;
}

describe('isRestorable', () => {
  it('rejects javascript:, data: and debug pages but accepts ordinary chrome:// pages', () => {
    expect(isRestorable('https://a.com')).toBe(true);
    expect(isRestorable('file:///home/x.html')).toBe(true);
    expect(isRestorable('chrome://newtab/')).toBe(true);
    expect(isRestorable('chrome://newtab')).toBe(true);
    expect(isRestorable('chrome://settings')).toBe(true);
    expect(isRestorable('CHROME://extensions')).toBe(true);
    expect(isRestorable('chrome://kill')).toBe(false);
    expect(isRestorable('javascript:alert(1)')).toBe(false);
    expect(isRestorable('data:text/html,hi')).toBe(false);
    expect(isRestorable('')).toBe(false);
    expect(isRestorable('   ')).toBe(false);
  });
  it('accepts pages Chrome opens for an extension', () => {
    for (const url of [
      'chrome://extensions/',
      'chrome://settings',
      'CHROME://history',
      'chrome://version/',
      'chrome-extension://otherextension/page.html',
      'view-source:https://a.com',
      'about:blank',
      'file:///x.html',
    ])
      expect(isRestorable(url), url).toBe(true);
  });
  it('refuses unsafe schemes, pages Chrome refuses and debug pages', () => {
    for (const url of [
      'vbscript:x',
      'blob:https://a.com/1',
      'chrome-untrusted://terminal/',
      'devtools://devtools/bundled/inspector.html',
      'chrome://kill',
      'chrome://crash/',
      'CHROME://Restart',
      'chrome://quit?x',
      'about:kill',
      ' data:,hi',
    ])
      expect(isRestorable(url), url).toBe(false);
    for (const host of BROWSER_DEBUG_HOSTS) expect(isRestorable(`chrome://${host}/`), host).toBe(false);
  });
  it('detects file links and reads file access', async () => {
    expect(isFileUrl('FILE:///x')).toBe(true);
    expect(isFileUrl('https://file.com/')).toBe(false);
    expect(await fileAccessAllowed()).toBe(false);
    fake()._fileAccess = true;
    expect(await fileAccessAllowed()).toBe(true);
    vi.spyOn(chrome.extension, 'isAllowedFileSchemeAccess').mockRejectedValueOnce(new Error('x'));
    expect(await fileAccessAllowed()).toBe(false);
  });
  it('recognises own pages', () => {
    expect(isOwnPage(dash())).toBe(true);
    expect(isOwnPage('https://a.com')).toBe(false);
    expect(isOwnPage(undefined)).toBe(false);
  });
});

describe('restoreTabs', () => {
  beforeEach(() => {
    n = 0;
  });

  it('opens a new window with pinned state and native groups; failures are skipped and reported', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    const ng = { key: '7', title: 'Research', color: 'blue' as const };
    const tabs = [
      st('https://pin.com/', { pinned: true }),
      st('https://a.com/', { nativeGroup: ng }),
      st('chrome://kill/'),
      st('https://b.com/', { nativeGroup: ng }),
      st('https://c.com/'),
      st('https://d.com/', { nativeGroup: { key: '8', title: 'Other', color: 'red' } }),
    ];
    const r = await restoreTabs(tabs, { where: 'new', nativeGroups: true });
    expect(r.failed).toEqual(['s3']);
    expect(r.opened).toEqual(['s1', 's2', 's4', 's5', 's6']);
    const win = fake()._windows.find((w) => w.id === r.windowId)!;
    expect(win.focused).toBe(true);
    const opened = fake()._tabs.filter((t) => t.windowId === r.windowId);
    expect(opened.map((t) => t.url)).toEqual(['https://pin.com/', 'https://a.com/', 'https://b.com/', 'https://c.com/', 'https://d.com/']);
    expect(opened[0].pinned).toBe(true);
    expect(opened[1].groupId).toBe(opened[2].groupId);
    expect(opened[1].groupId).not.toBe(-1);
    expect(opened[3].groupId).toBe(-1);
    const g1 = fake()._groups.find((g) => g.id === opened[1].groupId)!;
    expect(g1).toMatchObject({ title: 'Research', color: 'blue' });
    expect(fake()._groups.find((g) => g.id === opened[4].groupId)).toMatchObject({ title: 'Other', color: 'red' });
  });

  it('does not recreate groups when nativeGroups is off and opens in the background', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    const r = await restoreTabs([st('https://a.com/', { nativeGroup: { key: '1', title: 'x', color: 'grey' } })], {
      where: 'new',
      background: true,
    });
    expect(fake()._tabs.find((t) => t.url === 'https://a.com/')!.groupId).toBe(-1);
    expect(fake()._windows.find((w) => w.id === r.windowId)!.focused).toBe(false);
  });

  it('restores into the current window; only the first tab is activated', async () => {
    const win = fake()._openWindow([{ url: 'https://other.com/', active: true }]);
    const r = await restoreTabs([st('https://a.com/', { pinned: true }), st('https://b.com/')], { where: 'current' });
    expect(r.windowId).toBe(win);
    const [a, b] = fake()._tabs.filter((t) => t.windowId === win).slice(1);
    expect(a).toMatchObject({ url: 'https://a.com/', pinned: true, active: true });
    expect(b).toMatchObject({ url: 'https://b.com/', active: false });
  });

  it('background restore into the current window activates nothing', async () => {
    const win = fake()._openWindow([{ url: 'https://other.com/' }]);
    await restoreTabs([st('https://a.com/')], { where: 'current', background: true, windowId: win });
    expect(fake()._tabs.find((t) => t.url === 'https://a.com/')!.active).toBe(false);
  });

  it("smart: uses the current window only when it holds just Tabula Rasa's pages", async () => {
    const dashWin = fake()._openWindow([{ url: dash() }]);
    const r1 = await restoreTabs([st('https://a.com/')], { where: 'smart' });
    expect(r1.windowId).toBe(dashWin);
    const r2 = await restoreTabs([st('https://b.com/')], { where: 'smart' });
    expect(r2.windowId).not.toBe(dashWin);
  });

  it('opens a new window when there is no current window', async () => {
    const r = await restoreTabs([st('https://a.com/')], { where: 'current' });
    expect(r.opened).toEqual(['s1']);
    expect(fake()._windows).toHaveLength(1);
  });

  it('keeps going when a tab or the first window fails to open', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    vi.spyOn(chrome.windows, 'create').mockRejectedValueOnce(new Error('nope'));
    const orig = chrome.tabs.create.bind(chrome.tabs);
    vi.spyOn(chrome.tabs, 'create').mockImplementation(async (p: chrome.tabs.CreateProperties) => {
      if (p.url === 'https://bad.com/') throw new Error('refused');
      return orig(p);
    });
    const r = await restoreTabs([st('https://first.com/'), st('https://a.com/'), st('https://bad.com/'), st('https://c.com/')], { where: 'new' });
    expect(r.failed).toEqual(['s1', 's3']);
    expect(r.opened).toEqual(['s2', 's4']);
    expect(fake()._tabs.filter((t) => t.windowId === r.windowId).map((t) => t.url)).toEqual(['https://a.com/', 'https://c.com/']);
  });

  it('opens chrome:// pages and keeps file links while file access is off', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    const tabs = [st('chrome://extensions/'), st('file:///a.html'), st('chrome://settings/'), st('file:///b.html')];
    const r = await restoreTabs(tabs, { where: 'new' });
    expect(r.opened).toEqual(['s1', 's3']);
    expect(r.failed).toEqual(['s2', 's4']);
    expect(r.needFileAccess).toEqual(['s2', 's4']);
    expect(fake()._tabs.filter((t) => t.windowId === r.windowId).map((t) => t.url)).toEqual(['chrome://extensions/', 'chrome://settings/']);
    fake()._fileAccess = true;
    const r2 = await restoreTabs([st('file:///c.html'), st('chrome://kill/')], { where: 'new' });
    expect(r2).toMatchObject({ opened: ['s5'], failed: ['s6'], needFileAccess: [] });
  });

  it('asks about file access only when there is a file link', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    const spy = vi.spyOn(chrome.extension, 'isAllowedFileSchemeAccess');
    await restoreTabs([st('https://a.com/')], { where: 'new' });
    expect(spy).not.toHaveBeenCalled();
    const r = await restoreTabs([st('file:///a.html')], { where: 'new' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ opened: [], failed: ['s2'], needFileAccess: ['s2'] });
  });

  it('returns early when nothing can be opened', async () => {
    const r = await restoreTabs([st('javascript:void 0')], { where: 'new' });
    expect(r).toEqual({ opened: [], failed: ['s1'], needFileAccess: [] });
  });

  it('survives tab group API failures', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    vi.spyOn(chrome.tabs, 'group').mockRejectedValue(new Error('no groups'));
    const r = await restoreTabs([st('https://a.com/', { nativeGroup: { key: '1', title: 't', color: 'grey' } })], { where: 'new', nativeGroups: true });
    expect(r.opened).toEqual(['s1']);
  });
});

describe('restoreGroup', () => {
  beforeEach(() => {
    n = 0;
  });

  it('removes only the tabs that opened, as one undoable "Restore", and records activity', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    const store = await storeWith([st('https://a.com/'), st('chrome://kill/'), st('https://b.com/')]);
    const r = await restoreGroup(store, 'g', { where: 'new', removeAfter: true });
    expect(r.opened).toEqual(['s1', 's3']);
    expect(store.getState().groups.g.tabs.map((t) => t.id)).toEqual(['s2']);
    expect(store.lastUndoLabel()).toBe('Restore');
    await store.undo();
    expect(store.getState().groups.g.tabs).toHaveLength(3);
    const a = await loadActivity();
    expect(a.allTime!.restored).toBe(2);
  });

  it('opens a saved chrome://extensions/ page and removes it from the group', async () => {
    fake()._openWindow([{ url: dash() }]);
    const store = await storeWith([st('chrome://extensions/'), st('https://a.com/')]);
    const r = await restoreGroup(store, 'g', { where: 'current', removeAfter: true });
    expect(r).toMatchObject({ opened: ['s1', 's2'], failed: [] });
    expect(fake()._tabs.some((t) => t.url === 'chrome://extensions/')).toBe(true);
    expect(store.getState().groups.g).toBeUndefined();
  });

  it('keeps tabs when the group is locked or removeAfter is off', async () => {
    fake()._openWindow([{ url: 'https://other.com/' }]);
    const locked = await storeWith([st('https://a.com/')], { locked: true });
    await restoreGroup(locked, 'g', { where: 'current', removeAfter: true });
    expect(locked.getState().groups.g.tabs).toHaveLength(1);
    expect(locked.canUndo()).toBe(false);
    const keep = await storeWith([st('https://b.com/')]);
    await restoreGroup(keep, 'g', { where: 'current', removeAfter: false });
    expect(keep.getState().groups.g.tabs).toHaveLength(1);
  });

  it('as a window and as one native tab group', async () => {
    const win = fake()._openWindow([{ url: dash() }]);
    const store = await storeWith([st('https://p.com/', { pinned: true }), st('https://a.com/'), st('https://b.com/')]);
    const r = await restoreGroup(store, 'g', { where: 'current', removeAfter: false, asWindow: true, asTabGroup: { color: 'green' } });
    expect(r.windowId).not.toBe(win);
    const tabs = fake()._tabs.filter((t) => t.windowId === r.windowId);
    expect(tabs[0].groupId).toBe(-1);
    expect(tabs[1].groupId).toBe(tabs[2].groupId);
    expect(fake()._groups.find((g) => g.id === tabs[1].groupId)).toMatchObject({ title: 'My group', color: 'green' });
    const r2 = await restoreGroup(store, 'g', { where: 'new', removeAfter: false, asTabGroup: true });
    expect(r2.opened).toHaveLength(3);
  });

  it('returns an empty result for an unknown group', async () => {
    const store = await storeWith([]);
    expect(await restoreGroup(store, 'nope', { where: 'new', removeAfter: true })).toEqual({ opened: [], failed: [], needFileAccess: [] });
  });
});

describe('openSavedTab', () => {
  it('opens in a new tab and removes it unless kept or locked', async () => {
    const win = fake()._openWindow([{ url: dash() }]);
    const store = await storeWith([st('https://a.com/'), st('https://b.com/'), st('javascript:x')]);
    const [a, b, js] = store.getState().groups.g.tabs;
    expect(await openSavedTab(store, a.id, { keep: false })).toEqual({ opened: true });
    expect(fake()._tabs.find((t) => t.url === 'https://a.com/')).toMatchObject({ windowId: win, active: true });
    expect(store.getState().groups.g.tabs.map((t) => t.id)).toEqual([b.id, js.id]);
    expect(await openSavedTab(store, b.id, { keep: true, background: true })).toEqual({ opened: true });
    expect(fake()._tabs.find((t) => t.url === 'https://b.com/')!.active).toBe(false);
    expect(store.getState().groups.g.tabs).toHaveLength(2);
    expect(await openSavedTab(store, js.id, { keep: false })).toEqual({ opened: false, reason: 'blocked' });
    expect(await openSavedTab(store, 'missing', { keep: false })).toEqual({ opened: false });
    vi.spyOn(chrome.tabs, 'create').mockRejectedValueOnce(new Error('x'));
    expect(await openSavedTab(store, b.id, { keep: false })).toEqual({ opened: false, reason: 'error' });
    expect(store.getState().groups.g.tabs).toHaveLength(2);
  });

  it('opens chrome:// pages, and reports why a tab was kept', async () => {
    fake()._openWindow([{ url: dash() }]);
    const store = await storeWith([st('chrome://extensions/'), st('file:///notes.html'), st('chrome://kill/'), st('https://a.com/')]);
    const [ext, file, kill, a] = store.getState().groups.g.tabs;
    expect(await openSavedTab(store, ext.id, { keep: false })).toEqual({ opened: true });
    expect(fake()._tabs.some((t) => t.url === 'chrome://extensions/')).toBe(true);
    expect(await openSavedTab(store, file.id, { keep: false })).toEqual({ opened: false, reason: 'file-access' });
    expect(await openSavedTab(store, kill.id, { keep: false })).toEqual({ opened: false, reason: 'blocked' });
    expect(store.getState().groups.g.tabs.map((t) => t.id)).toEqual([file.id, kill.id, a.id]);
    fake()._fileAccess = true;
    expect(await openSavedTab(store, file.id, { keep: false })).toEqual({ opened: true });
    vi.spyOn(chrome.tabs, 'create').mockRejectedValueOnce(new Error('refused'));
    expect(await openSavedTab(store, a.id, { keep: false })).toEqual({ opened: false, reason: 'error' });
    expect(store.getState().groups.g.tabs.map((t) => t.id)).toEqual([kill.id, a.id]);
  });

  it('keeps tabs of locked groups', async () => {
    fake()._openWindow([{ url: dash() }]);
    const store = await storeWith([st('https://a.com/')], { locked: true });
    await openSavedTab(store, store.getState().groups.g.tabs[0].id, { keep: false });
    expect(store.getState().groups.g.tabs).toHaveLength(1);
  });
});
