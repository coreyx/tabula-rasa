/** Context menus (REQ-1.0.3, 1.0.9, 1.0.12). */
import { loadSettings, normalizeSite, saveSettings, type Settings } from '../core/settings';
import { openDashboard } from './common';
import { SAVE_MODES, saveByMode, type SaveMode } from './save';

export const MENU_TITLES: Record<SaveMode, string> = {
  tab: 'Save this tab',
  selected: 'Save selected tabs',
  all: 'Save all tabs',
  'all-except': 'Save all tabs except this one',
  left: 'Save tabs to the left',
  right: 'Save tabs to the right',
  group: 'Save this tab group',
  window: 'Save this window (including pinned and grouped)',
  'all-windows': 'Save all windows',
};

type Ctx = chrome.contextMenus.CreateProperties['contexts'];

/** Page (and tab, where the browser supports it) contexts. */
function pageContexts(): NonNullable<Ctx> {
  const types = (chrome.contextMenus as unknown as { ContextType?: Record<string, string> }).ContextType;
  const ctx = ['page'] as string[];
  if (types && Object.values(types).includes('tab')) ctx.push('tab');
  return ctx as NonNullable<Ctx>;
}

function create(p: chrome.contextMenus.CreateProperties) {
  chrome.contextMenus.create(p, () => void chrome.runtime.lastError);
}

let building: Promise<void> = Promise.resolve();

/** Removes all of Tabula Rasa's menu items and recreates them unless showContextMenus is off. */
export function rebuildMenus(settings?: Settings): Promise<void> {
  const run = building.then(async () => {
    const s = settings ?? (await loadSettings());
    await chrome.contextMenus.removeAll();
    if (!s.showContextMenus) return;
    const page = pageContexts();
    // Page/tab: a flat list (Chrome nests it under the extension's name).
    for (const mode of SAVE_MODES) create({ id: `page:save:${mode}`, title: MENU_TITLES[mode], contexts: page });
    create({ id: 'page:sep', type: 'separator', contexts: page });
    create({ id: 'page:exclude-site', title: 'Exclude this site', contexts: page });
    create({ id: 'page:open-dashboard', title: 'Open Tabula Rasa', contexts: page });
    create({ id: 'page:open-side-panel', title: 'Open side panel', contexts: page });
    // Toolbar button: at most 6 top-level items, so the save modes go in a submenu.
    create({ id: 'action:save', title: 'Save', contexts: ['action'] });
    for (const mode of SAVE_MODES) create({ id: `action:save:${mode}`, parentId: 'action:save', title: MENU_TITLES[mode], contexts: ['action'] });
    create({ id: 'action:exclude-site', title: 'Exclude this site', contexts: ['action'] });
    create({ id: 'action:open-dashboard', title: 'Open Tabula Rasa', contexts: ['action'] });
    create({ id: 'action:open-side-panel', title: 'Open side panel', contexts: ['action'] });
  });
  building = run.catch(() => undefined);
  return run;
}

/** Adds the site of `url` to the excluded-sites list. Returns the normalised site, or '' if none. */
export async function excludeSite(url: string | undefined): Promise<string> {
  const site = normalizeSite(url ?? '');
  if (!site || !/^https?:/i.test(url ?? 'https:')) return '';
  const cur = await loadSettings();
  if (!cur.excludedSites.includes(site)) await saveSettings({ excludedSites: [...cur.excludedSites, site] });
  return site;
}

export function openSidePanel(tab?: chrome.tabs.Tab): Promise<void> {
  // Must be called before any await so the user gesture is still valid.
  const open = (windowId: number) => Promise.resolve(chrome.sidePanel.open({ windowId }));
  if (tab?.windowId !== undefined) return open(tab.windowId).catch((e) => console.warn('Tabula Rasa: side panel', e));
  return chrome.windows
    .getLastFocused()
    .then((w) => (w?.id !== undefined ? open(w.id) : undefined))
    .catch((e) => console.warn('Tabula Rasa: side panel', e));
}

export async function onMenuClicked(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): Promise<void> {
  const id = String(info.menuItemId).replace(/^(page|action):/, '');
  if (id === 'open-side-panel') return openSidePanel(tab);
  if (id === 'open-dashboard') {
    await openDashboard();
    return;
  }
  if (id === 'exclude-site') {
    await excludeSite(info.pageUrl || tab?.url);
    return;
  }
  const m = /^save:(.+)$/.exec(id);
  if (m && (SAVE_MODES as string[]).includes(m[1])) await saveByMode(m[1] as SaveMode, { tab });
}
