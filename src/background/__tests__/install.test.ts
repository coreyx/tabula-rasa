import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listSnapshots } from '../../core/snapshots';
import { stateToKeys } from '../../core/store';
import { emptyState } from '../../core/model';
import { createGroup } from '../../core/ops';
import { CRASH_ALARM, FILE_BACKUP_ALARM, SAFETY_NET_ALARM } from '../backups';
import { HISTORY_PURGE_ALARM } from '../history';
import { onInstalled, onStartup, setupFromSettings } from '../install';
import { onAlarm, onSettingsChanged, onStorageChanged, registerAll } from '../main';
import { dashUrl, fake, resetBackground, setSettings, tick } from './helpers';

beforeEach(resetBackground);

describe('install and startup (acceptance 23.1)', () => {
  it('first install opens the welcome page and never saves or closes tabs', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }]);
    await onInstalled({ reason: 'install' });
    expect(fake()._tabs.map((t) => t.url)).toEqual(['https://a.com/', 'https://b.com/', chrome.runtime.getURL('welcome.html')]);
    expect(Object.keys(fake().storage.local.data).filter((k) => k.startsWith('g:'))).toEqual([]);
    expect(fake()._contextMenus.length).toBeGreaterThan(0);
    expect(fake().alarms._alarms[HISTORY_PURGE_ALARM]).toBeDefined();
    expect(fake().alarms._alarms[CRASH_ALARM]).toBeDefined();
  });

  it('a new install opens the save menu from the toolbar button', async () => {
    await onInstalled({ reason: 'install' });
    expect(fake().action._popup).toBe('popup.html');
  });

  it('an update keeps a stored toolbar choice', async () => {
    await setSettings({ toolbarAction: 'save' });
    await onInstalled({ reason: 'update', previousVersion: '0.1.0' });
    expect(fake().action._popup).toBe('');
  });

  it('update takes an update snapshot and opens release notes only when enabled', async () => {
    await chrome.storage.local.set(stateToKeys(createGroup(emptyState(), { id: 'g', tabs: [] })));
    fake()._openWindow([{ url: 'https://a.com/' }]);
    await onInstalled({ reason: 'update', previousVersion: '0.0.9' });
    expect((await listSnapshots()).map((m) => m.reason)).toEqual(['update']);
    expect(fake()._tabs).toHaveLength(1);
    await setSettings({ showWhatsNew: true });
    await onInstalled({ reason: 'update' });
    expect(fake()._tabs.map((t) => t.url)).toContain(dashUrl() + '#/whats-new');
    await onInstalled({ reason: 'chrome_update' });
  });

  it('opens the dashboard on startup only when enabled', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }]);
    await onStartup();
    expect(fake()._tabs).toHaveLength(1);
    await setSettings({ openDashboardOnStartup: true, toolbarAction: 'popup' });
    await onStartup();
    expect(fake()._tabs.map((t) => t.url)).toContain(dashUrl());
    expect(fake().action._popup).toBe('popup.html');
  });

  it('setup tolerates failures', async () => {
    vi.spyOn(chrome.contextMenus, 'removeAll').mockRejectedValueOnce(new Error('x'));
    await expect(setupFromSettings()).resolves.toBeUndefined();
  });
});

describe('settings and storage changes', () => {
  it('keeps menus, popup, alarms and mirrors in sync with settings', async () => {
    await chrome.storage.local.set(stateToKeys(createGroup(emptyState(), { id: 'g', tabs: [{ id: 't', url: 'https://a.com/', title: 'A' }] })));
    await setupFromSettings();
    const before = { showContextMenus: true, toolbarAction: 'save', fileBackups: 'off', syncSafetyNet: false, bookmarkMirror: false };
    fake().permissions._granted.add('bookmarks');
    await onSettingsChanged(before, { ...before, showContextMenus: false, toolbarAction: 'popup', fileBackups: 'weekly', syncSafetyNet: true, bookmarkMirror: true });
    expect(fake()._contextMenus).toHaveLength(0);
    expect(fake().action._popup).toBe('popup.html');
    expect(fake().alarms._alarms[FILE_BACKUP_ALARM]).toBeDefined();
    expect(fake().storage.sync.data['sn:meta']).toBeDefined();
    expect(fake()._bookmarks.some((b) => b.title === 'Tabula Rasa')).toBe(true);
    await onSettingsChanged(undefined, undefined); // no-op
  });

  it('routes storage changes', async () => {
    await chrome.storage.local.set(stateToKeys(createGroup(emptyState(), { id: 'g', tabs: [] })));
    await onStorageChanged({ 'g:g': { newValue: {} } }, 'local');
    expect(await listSnapshots()).toHaveLength(1);
    expect(fake().alarms._alarms[SAFETY_NET_ALARM]).toBeDefined();
    await onStorageChanged({ settings: { oldValue: {}, newValue: { showContextMenus: false } } }, 'local');
    await onStorageChanged({ 'g:g': { newValue: {} } }, 'sync');
  });

  it('routes alarms', async () => {
    await onAlarm({ name: HISTORY_PURGE_ALARM });
    await onAlarm({ name: 'unknown' });
  });
});

describe('service worker registration', () => {
  it('registers every listener synchronously', () => {
    registerAll();
    const f = fake();
    for (const ev of [
      f.runtime.onInstalled,
      f.runtime.onStartup,
      f.runtime.onMessage,
      f.action.onClicked,
      f.commands.onCommand,
      f.contextMenus.onClicked,
      f.omnibox.onInputChanged,
      f.omnibox.onInputEntered,
      f.notifications.onClicked,
      f.notifications.onButtonClicked,
      f.tabs.onCreated,
      f.tabs.onUpdated,
      f.tabs.onRemoved,
      f.windows.onCreated,
      f.windows.onRemoved,
      f.alarms.onAlarm,
    ])
      expect(ev.listeners.length).toBeGreaterThan(0);
  });

  it('the entry module registers on import, and listener errors are logged, not thrown', async () => {
    vi.resetModules();
    await import('../index');
    expect(fake().runtime.onInstalled.listeners).toHaveLength(1);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(chrome.tabs, 'create').mockRejectedValue(new Error('boom'));
    await fake().runtime.onInstalled.fire({ reason: 'install' });
    for (let i = 0; i < 10; i++) await tick();
    expect(err).toHaveBeenCalled();
    await fake().commands.onCommand.fire('open-dashboard', undefined);
    await fake().omnibox.onInputEntered.fire('x', 'currentTab');
    await fake().notifications.onButtonClicked.fire('tr-saved:1', 0);
    await fake().windows.onCreated.fire({});
    await fake().windows.onRemoved.fire(1);
    await fake().tabs.onRemoved.fire(5, { windowId: 1, isWindowClosing: false });
    for (let i = 0; i < 10; i++) await tick();
  });
});

describe('notification buttons, through the registered listeners', () => {
  /** Saves with one normal and one incognito tab in "ask" mode and returns the incognito question's id. */
  async function askAboutOneTab(): Promise<string> {
    await setSettings({ incognitoSaving: 'ask', saveInBackground: true });
    fake()._openWindow([{ url: 'https://n.example/' }, { url: 'https://i.example/', incognito: true }]);
    const { saveByMode } = await import('../save');
    await saveByMode('all');
    return fake()._notifications.at(-1)!.id;
  }
  const incognitoTabOpen = () => fake()._tabs.some((t) => t.url === 'https://i.example/');

  beforeEach(() => registerAll());

  it('"Save them" saves the incognito tab', async () => {
    const id = await askAboutOneTab();
    await fake().notifications.onButtonClicked.fire(id, 0);
    for (let i = 0; i < 10; i++) await tick();
    expect(incognitoTabOpen()).toBe(false);
    expect(Object.values(fake().storage.local.data).some((v) => JSON.stringify(v).includes('https://i.example/'))).toBe(true);
  });

  it('"Leave open" leaves the tab open and saves nothing', async () => {
    const id = await askAboutOneTab();
    await fake().notifications.onButtonClicked.fire(id, 1);
    for (let i = 0; i < 10; i++) await tick();
    expect(incognitoTabOpen()).toBe(true);
    expect(Object.values(fake().storage.local.data).some((v) => JSON.stringify(v).includes('https://i.example/'))).toBe(false);
  });

  it('clicking the notification itself leaves the tab open', async () => {
    const id = await askAboutOneTab();
    await fake().notifications.onClicked.fire(id);
    for (let i = 0; i < 10; i++) await tick();
    expect(incognitoTabOpen()).toBe(true);
    expect(fake()._clearedNotifications).toContain(id);
  });

  it('the "saved" notification still opens the dashboard', async () => {
    await fake().notifications.onClicked.fire('tr-saved:1');
    for (let i = 0; i < 10; i++) await tick();
    expect(fake()._tabs.some((t) => t.url === dashUrl())).toBe(true);
  });
});
