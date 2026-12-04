import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState } from '../../core/model';
import { createGroup } from '../../core/ops';
import { loadSettings } from '../../core/settings';
import { stateToKeys } from '../../core/store';
import {
  escapeXml,
  onActionClicked,
  onCommand,
  onMessage,
  onOmniboxInputChanged,
  onOmniboxInputEntered,
  searchSavedTabs,
  syncActionPopup,
} from '../actions';
import { openDashboard } from '../common';
import { excludeSite, MENU_TITLES, onMenuClicked, openSidePanel, rebuildMenus } from '../menus';
import { setAgentConnectionForTests, type AgentConnection } from '../agent/connection';
import { dashUrl, fake, libraryGroups, resetBackground, setSettings } from './helpers';

beforeEach(resetBackground);

const click = (id: string, tab?: chrome.tabs.Tab, pageUrl?: string) =>
  onMenuClicked({ menuItemId: id, editable: false, pageUrl } as chrome.contextMenus.OnClickData, tab);

describe('context menus', () => {
  it('creates page and action items for every save mode, and removes them when turned off', async () => {
    await rebuildMenus();
    const items = fake()._contextMenus;
    const page = items.filter((i) => String(i.id).startsWith('page:save:'));
    expect(page.map((i) => i.title).sort()).toEqual(Object.values(MENU_TITLES).sort());
    expect(page).toHaveLength(9);
    const actionTop = items.filter((i) => i.contexts?.includes('action') && !i.parentId);
    expect(actionTop.length).toBeLessThanOrEqual(6);
    expect(items.map((i) => i.title)).toEqual(expect.arrayContaining(['Exclude this site', 'Open Tabula Rasa', 'Open side panel']));
    await rebuildMenus();
    expect(fake()._contextMenus).toHaveLength(items.length);
    await rebuildMenus({ ...(await loadSettings()), showContextMenus: false });
    expect(fake()._contextMenus).toHaveLength(0);
  });

  it('adds the tab context where the browser supports it', async () => {
    (chrome.contextMenus as unknown as { ContextType: Record<string, string> }).ContextType = { PAGE: 'page', TAB: 'tab' };
    await rebuildMenus();
    expect(fake()._contextMenus.find((i) => i.id === 'page:save:all')!.contexts).toEqual(['page', 'tab']);
  });

  it('each save item saves exactly its tab set (acceptance 1.2)', async () => {
    await setSettings({ closeOnSave: false, saveInBackground: true });
    const win = fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }, { url: 'https://c.com/' }]);
    const b = fake()._tabs.find((t) => t.url === 'https://b.com/')!;
    await click('page:save:left', b);
    await click('action:save:right', b);
    await click('page:save:tab', b);
    await click('page:save:nope', b);
    const groups = await libraryGroups();
    expect(groups.map((g) => g.tabs.map((t) => t.url)).sort()).toEqual([['https://a.com/'], ['https://b.com/'], ['https://c.com/']]);
    expect(win).toBe(1);
  });

  it('exclude, open dashboard and open side panel', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }]);
    const tab = fake()._tabs[0];
    await click('page:exclude-site', tab, 'https://www.Example.com/path');
    await click('action:exclude-site', tab);
    await click('page:exclude-site', tab, 'https://www.example.com/again');
    expect((await loadSettings()).excludedSites).toEqual(['example.com', 'a.com']);
    expect(await excludeSite('chrome://settings')).toBe('');
    expect(await excludeSite(undefined)).toBe('');
    await click('page:open-dashboard', tab);
    expect(fake()._tabs.some((t) => t.url === dashUrl())).toBe(true);
    const open = vi.spyOn(chrome.sidePanel, 'open');
    await click('action:open-side-panel', tab);
    expect(open).toHaveBeenCalledWith({ windowId: tab.windowId });
    await openSidePanel();
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe('toolbar (acceptance 1.7)', () => {
  it("'save' saves the window", async () => {
    await setSettings({ toolbarAction: 'save' });
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }]);
    await onActionClicked(fake()._tabs[0]);
    expect((await libraryGroups())[0].tabs).toHaveLength(2);
    expect(fake()._tabs.map((t) => t.url)).toEqual([dashUrl()]);
  });

  it("'dashboard' opens the dashboard without saving", async () => {
    await setSettings({ toolbarAction: 'dashboard' });
    fake()._openWindow([{ url: 'https://a.com/' }]);
    await onActionClicked(fake()._tabs[0]);
    expect(await libraryGroups()).toHaveLength(0);
    expect(fake()._tabs.map((t) => t.url)).toEqual(['https://a.com/', dashUrl()]);
  });

  it("'popup' sets the popup, and clears it in other modes", async () => {
    await setSettings({ toolbarAction: 'popup' });
    await syncActionPopup();
    expect(fake().action._popup).toBe('popup.html');
    await setSettings({ toolbarAction: 'save' });
    await syncActionPopup();
    expect(fake().action._popup).toBe('');
    // A click in popup mode (popup not set yet) sets it and falls back to the dashboard.
    await setSettings({ toolbarAction: 'popup' });
    fake()._openWindow([{ url: 'https://a.com/' }]);
    await onActionClicked();
    expect(fake().action._popup).toBe('popup.html');
    expect(fake()._tabs.some((t) => t.url === dashUrl())).toBe(true);
    // With openPopup available it is used instead.
    const openPopup = vi.fn(async () => undefined);
    (chrome.action as unknown as { openPopup: unknown }).openPopup = openPopup;
    await onActionClicked();
    expect(openPopup).toHaveBeenCalled();
  });

  it('survives setPopup errors', async () => {
    vi.spyOn(chrome.action, 'setPopup').mockRejectedValueOnce(new Error('x'));
    await expect(syncActionPopup()).resolves.toBeUndefined();
  });
});

describe('commands', () => {
  it('dispatches each command', async () => {
    await setSettings({ saveInBackground: true });
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }, { url: 'https://c.com/' }]);
    await onCommand('save-current-tab', fake()._tabs[0]);
    expect((await libraryGroups())[0].tabs.map((t) => t.url)).toEqual(['https://a.com/']);
    await onCommand('save-all');
    expect(await libraryGroups()).toHaveLength(2);
    await onCommand('open-dashboard');
    expect(fake()._tabs.filter((t) => t.url === dashUrl())).toHaveLength(1);
    const open = vi.spyOn(chrome.sidePanel, 'open');
    await onCommand('open-side-panel', fake()._tabs[0]);
    expect(open).toHaveBeenCalled();
    await onCommand('unknown');
  });
});

describe('openDashboard', () => {
  it('focuses an existing dashboard (navigating to a route) or creates one', async () => {
    const w1 = fake()._openWindow([{ url: dashUrl() + '#/stats' }]);
    const w2 = fake()._openWindow([{ url: 'https://a.com/' }]);
    const tab = await openDashboard('/settings');
    expect(tab!.windowId).toBe(w1);
    expect(fake()._tabs.find((t) => t.windowId === w1)!.url).toBe(dashUrl() + '#/settings');
    expect(fake()._windows.find((w) => w.id === w1)!.focused).toBe(true);
    await openDashboard();
    expect(fake()._tabs.filter((t) => (t.url ?? '').startsWith(dashUrl()))).toHaveLength(1);
    await openDashboard('#/closed', { windowId: w2, active: false });
    expect(fake()._tabs.find((t) => t.windowId === w1)!.url).toBe(dashUrl() + '#/closed');
  });

  it('creates a dashboard in the given window', async () => {
    const w = fake()._openWindow([{ url: 'https://a.com/' }]);
    fake()._openWindow([{ url: 'https://b.com/' }]);
    const tab = await openDashboard(undefined, { windowId: w });
    expect(tab!.windowId).toBe(w);
    expect(tab!.url).toBe(dashUrl());
  });

  it('answers the openDashboard message', async () => {
    const r = await new Promise((resolve) => expect(onMessage({ type: 'openDashboard', route: '#/saved' }, {}, resolve)).toBe(true));
    expect(r).toEqual({ ok: true });
    vi.spyOn(chrome.tabs, 'query').mockRejectedValueOnce(new Error('x'));
    vi.spyOn(chrome.tabs, 'create').mockRejectedValueOnce(new Error('boom'));
    const r2 = await new Promise((resolve) => onMessage({ type: 'openDashboard' }, {}, resolve));
    expect(r2).toMatchObject({ ok: false });
  });

  it('checks the connector again when Settings asks', async () => {
    const checkAgain = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no port'));
    setAgentConnectionForTests({ checkAgain } as unknown as AgentConnection);
    try {
      const ok = await new Promise((resolve) => expect(onMessage({ type: 'agentCheckAgain' }, {}, resolve)).toBe(true));
      expect(ok).toEqual({ ok: true });
      const failed = await new Promise((resolve) => onMessage({ type: 'agentCheckAgain' }, {}, resolve));
      expect(failed).toEqual({ ok: false, error: 'Error: no port' });
      expect(checkAgain).toHaveBeenCalledTimes(2);
    } finally {
      setAgentConnectionForTests(null);
    }
  });
});

describe('omnibox', () => {
  async function library() {
    const s = createGroup(emptyState(), {
      id: 'g',
      tabs: Array.from({ length: 12 }, (_, i) => ({ id: 't' + i, url: `https://docs${i}.example/`, title: `Docs <${i}> & "more"` })),
    });
    await chrome.storage.local.set(stateToKeys(createGroup(s, { id: 'h', tabs: [{ id: 'z', url: 'https://zed.com/', title: 'Zed' }] })));
  }

  it('suggests up to 8 saved tabs with escaped descriptions', async () => {
    await library();
    const suggest = vi.fn();
    await onOmniboxInputChanged('DOCS', suggest);
    const list = suggest.mock.calls[0][0] as chrome.omnibox.SuggestResult[];
    expect(list).toHaveLength(8);
    expect(list[0].content).toBe('https://docs0.example/');
    expect(list[0].description).toBe('Docs &lt;0&gt; &amp; &quot;more&quot; - <url>https://docs0.example/</url>');
    await onOmniboxInputChanged('   ', suggest);
    expect(suggest.mock.calls[1][0]).toEqual([]);
    await onOmniboxInputChanged('zed.com', suggest);
    expect(suggest.mock.calls[2][0]).toHaveLength(1);
  });

  it('opens a chosen suggestion, or searches in the dashboard', async () => {
    await library();
    fake()._openWindow([{ url: 'https://a.com/', active: true }]);
    await onOmniboxInputEntered('https://zed.com/', 'currentTab');
    expect(fake()._tabs[0].url).toBe('https://zed.com/');
    await onOmniboxInputEntered('https://docs1.example/', 'newBackgroundTab');
    expect(fake()._tabs.find((t) => t.url === 'https://docs1.example/')!.active).toBe(false);
    await onOmniboxInputEntered('hello world', 'currentTab');
    expect(fake()._tabs.some((t) => t.url === dashUrl() + '#/saved?q=hello%20world')).toBe(true);
  });

  it('opens saved chrome:// pages, and searches instead when a page cannot be opened', async () => {
    const saved = [
      { id: 'e', url: 'chrome://extensions/', title: 'Extensions' },
      { id: 'k', url: 'chrome://kill/', title: 'Kill' },
      { id: 'f', url: 'file:///home/notes.html', title: 'Notes' },
      { id: 'r', url: 'https://refused.example/', title: 'Refused' },
    ];
    await chrome.storage.local.set(stateToKeys(createGroup(emptyState(), { id: 'g', tabs: saved })));
    fake()._openWindow([{ url: 'https://a.com/', active: true }]);
    await onOmniboxInputEntered('chrome://extensions/', 'newForegroundTab');
    expect(fake()._tabs.some((t) => t.url === 'chrome://extensions/')).toBe(true);
    await onOmniboxInputEntered('chrome://kill/', 'newForegroundTab');
    expect(fake()._tabs.some((t) => t.url === 'chrome://kill/')).toBe(false);
    expect(fake()._tabs.some((t) => t.url === dashUrl() + '#/saved?q=chrome%3A%2F%2Fkill%2F')).toBe(true);
    // The fake has no file access, like Chrome with "Allow access to file URLs" off.
    await onOmniboxInputEntered('file:///home/notes.html', 'currentTab');
    expect(fake()._tabs[0].url).toBe('https://a.com/');
    expect(
      fake()._tabs.some((t) => t.url === dashUrl() + '#/saved?q=' + encodeURIComponent('file:///home/notes.html')),
    ).toBe(true);
    vi.spyOn(chrome.tabs, 'update').mockRejectedValueOnce(new Error('refused'));
    await onOmniboxInputEntered('https://refused.example/', 'currentTab');
    expect(
      fake()._tabs.some((t) => t.url === dashUrl() + '#/saved?q=' + encodeURIComponent('https://refused.example/')),
    ).toBe(true);
  });

  it('suggests nothing when the store fails, and helpers behave', async () => {
    const suggest = vi.fn();
    vi.spyOn(chrome.storage.local, 'get').mockRejectedValueOnce(new Error('x'));
    await onOmniboxInputChanged('a', suggest);
    expect(suggest).toHaveBeenCalledWith([]);
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;');
    const dup = { url: 'u', title: 'same', id: '1' };
    expect(searchSavedTabs([{ tabs: [dup, { ...dup, id: '2' }] }], 'same')).toHaveLength(1);
  });
});
