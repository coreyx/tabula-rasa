/** The dashboard page: toolbar, sidebar, group list, optional live tabs panel, and the secondary views. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Store } from '../../core/store';
import type { GroupSort } from '../../core/settings';
import { Icon } from '../components/Icon';
import { useMenu, type MenuItem } from '../components/Menu';
import { useToast } from '../components/Toast';
import { useHashRoute, useUndoState } from '../hooks';
import { t } from '../i18n';
import { SUPPORT_URL } from '../links';
import { useActions } from '../library/actions';
import { emptySelection, useLib } from '../library/context';
import { FooterTotals, GroupList } from '../library/GroupList';
import { Sidebar } from '../library/Sidebar';
import type { VisibleResult } from '../library/visible';
import { BackupsView } from '../views/BackupsView';
import { ClosedView } from '../views/ClosedView';
import { ImportExportView } from '../views/ImportExportView';
import { setPendingImport } from '../views/pendingImport';
import { FileDropOverlay } from './FileDrop';
import { SettingsView } from '../views/SettingsView';
import { StatsView } from '../views/StatsView';
import { WhatsNewView } from '../views/WhatsNewView';
import { ActionBar } from './ActionBar';
import { Banners } from './Banners';
import { CommandPalette, type PaletteCommand } from './CommandPalette';
import { openSidePanel, requestSave } from './commands';
import { LivePanel } from './LivePanel';
import { LibraryShell } from './Shell';
import { ShortcutsHelp } from './ShortcutsHelp';
import { SidebarResizer } from './SidebarResizer';
import { Button, IconButton } from '../components/Button';

export function Dashboard({ store }: { store: Store }) {
  return <LibraryShell store={store} surface="dashboard">{(visible) => <DashboardBody visible={visible} />}</LibraryShell>;
}

const VIEWS: Record<string, () => React.ReactElement> = {
  closed: ClosedView,
  stats: StatsView,
  backups: BackupsView,
  settings: SettingsView,
  import: ImportExportView,
  'whats-new': WhatsNewView,
};

const isTyping = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

function DashboardBody({ visible }: { visible: VisibleResult }) {
  const lib = useLib();
  const actions = useActions();
  const toast = useToast();
  const [route, go] = useHashRoute();
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const View = VIEWS[route.path];
  const showLive = lib.settings.showLivePanel && !View;
  const importFile = useCallback(
    (file: File) => {
      setPendingImport(file);
      go('import');
    },
    [go],
  );

  const save = useCallback(
    async (mode: 'all' | 'window' | 'all-windows') => {
      const r = await requestSave(mode);
      if (!r.ok) toast(r.error || t('errSave', 'Couldn’t save those tabs.'), { kind: 'error' });
    },
    [toast],
  );

  const commands = useMemo<PaletteCommand[]>(
    () => [
      { id: 'save-all', label: t('saveAllTabs', 'Save all tabs in this window'), icon: 'save', run: () => void save('all') },
      { id: 'save-windows', label: t('saveAllWindows', 'Save tabs from all windows'), icon: 'window', run: () => void save('all-windows') },
      { id: 'new-folder', label: t('newFolder', 'New folder'), icon: 'folderPlus', run: () => void actions.createFolder(null) },
      { id: 'new-group', label: t('newEmptyGroup', 'New empty group'), icon: 'plus', run: () => void actions.createGroup(lib.folder === 'all' || lib.folder === 'unfiled' || lib.folder === 'starred' ? null : lib.folder) },
      { id: 'all', label: t('allGroups', 'All groups'), icon: 'layers', run: () => (go('saved'), lib.setFolder('all')) },
      { id: 'starred', label: t('starred', 'Starred'), icon: 'star', run: () => (go('saved'), lib.setFolder('starred')) },
      { id: 'unfiled', label: t('unfiled', 'Unfiled'), icon: 'inbox', run: () => (go('saved'), lib.setFolder('unfiled')) },
      { id: 'closed', label: t('recentlyClosed', 'Recently closed'), icon: 'clock', run: () => go('closed') },
      { id: 'stats', label: t('stats', 'Statistics'), icon: 'chart', run: () => go('stats') },
      { id: 'backups', label: t('backups', 'Backups'), icon: 'backup', run: () => go('backups') },
      { id: 'import', label: t('importExport', 'Import and export'), icon: 'upload', run: () => go('import') },
      { id: 'settings', label: t('settings', 'Settings'), icon: 'settings', run: () => go('settings') },
      { id: 'live', label: t('toggleLive', 'Show or hide live tabs'), icon: 'panel', run: () => lib.setSettings({ showLivePanel: !lib.settings.showLivePanel }) },
      { id: 'sidepanel', label: t('openSidePanel', 'Open in side panel'), icon: 'sidebar', run: () => void openSidePanel() },
      { id: 'theme', label: t('toggleTheme', 'Switch light or dark'), icon: 'moon', run: () => lib.setSettings({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }) },
      { id: 'collapse', label: t('collapseAll', 'Collapse all groups'), icon: 'collapse', run: () => void actions.setAllCollapsed(visible.order.groups, true) },
      { id: 'expand', label: t('expandAll', 'Expand all groups'), icon: 'expand', run: () => void actions.setAllCollapsed(visible.order.groups, false) },
      { id: 'undo', label: t('undo', 'Undo'), icon: 'undo', shortcut: 'Ctrl+Z', run: () => void actions.undo() },
      { id: 'redo', label: t('redo', 'Redo'), icon: 'redo', shortcut: 'Ctrl+Shift+Z', run: () => void actions.redo() },
      { id: 'help', label: t('shortcuts', 'Keyboard shortcuts'), icon: 'keyboard', shortcut: '?', run: () => setHelp(true) },
    ],
    [actions, lib, go, save, visible.order.groups],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') return e.preventDefault(), setPalette(true);
      if (isTyping(e)) return;
      if (mod && e.key.toLowerCase() === 'z') return e.preventDefault(), void (e.shiftKey ? actions.redo() : actions.undo());
      if (mod && e.key.toLowerCase() === 'y') return e.preventDefault(), void actions.redo();
      if (mod || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        // Focus at once when the search box is already on screen, so keys typed straight after / land in it. Other
        // views first switch to the library, where the box mounts on the next render.
        if (searchRef.current) return searchRef.current.focus();
        go('saved');
        return void setTimeout(() => searchRef.current?.focus());
      }
      if (e.key === '?') return e.preventDefault(), setHelp(true);
      if (e.key === 'Escape') return lib.setSelection(emptySelection()), lib.setTagFilter([]);
      if (e.key === 'j' || e.key === 'k') {
        const cards = [...document.querySelectorAll<HTMLElement>('.group-card')];
        if (!cards.length) return;
        const cur = cards.findIndex((c) => c.contains(document.activeElement));
        const next = e.key === 'j' ? Math.min(cards.length - 1, cur + 1) : Math.max(0, cur < 0 ? 0 : cur - 1);
        e.preventDefault();
        cards[next].focus();
        cards[next].scrollIntoView({ block: 'nearest' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, lib, go]);

  return (
    <div className={'app' + (showLive ? ' with-live' : '')} style={{ '--sidebar-w': lib.settings.sidebarWidth + 'px' } as React.CSSProperties}>
      <a className="skip-link" href="#main">
        {t('skipToMain', 'Skip to saved groups')}
      </a>
      <Toolbar searchRef={searchRef} route={route.path} go={go} onPalette={() => setPalette(true)} onHelp={() => setHelp(true)} save={save} visible={visible} />
      {View ? (
        <main className="view" id="main">
          <View />
        </main>
      ) : (
        <>
          <Sidebar />
          <SidebarResizer width={lib.settings.sidebarWidth} onChange={(w) => lib.setSettings({ sidebarWidth: w })} />
          <main className="library" id="main" aria-label={t('savedGroups', 'Saved groups')}>
            <ActionBar />
            <Banners />
            <GroupList visible={visible} />
            <FooterTotals visible={visible} />
          </main>
          {showLive && <LivePanel onClose={() => lib.setSettings({ showLivePanel: false })} />}
        </>
      )}
      {/* The import panel has its own drop target, which shows the same preview in place. */}
      {route.path !== 'import' && <FileDropOverlay onFile={importFile} />}
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      {help && <ShortcutsHelp onClose={() => setHelp(false)} />}
    </div>
  );
}

const SORTS: [GroupSort, () => string][] = [
  ['manual', () => t('sortManual', 'My order')],
  ['newest', () => t('sortNewest', 'Newest first')],
  ['oldest', () => t('sortOldest', 'Oldest first')],
  ['title', () => t('sortTitle', 'Title A–Z')],
  ['count', () => t('sortCount', 'Most tabs')],
];

function Toolbar({
  searchRef,
  route,
  go,
  onPalette,
  onHelp,
  save,
  visible,
}: {
  searchRef: React.RefObject<HTMLInputElement | null>;
  route: string;
  go: (p: string) => void;
  onPalette: () => void;
  onHelp: () => void;
  save: (mode: 'all' | 'window' | 'all-windows') => Promise<void>;
  visible: VisibleResult;
}) {
  const lib = useLib();
  const actions = useActions();
  const menu = useMenu();
  const undo = useUndoState(lib.store);
  const inLibrary = !VIEWS[route];

  const nav: [string, string, Parameters<typeof Icon>[0]['name']][] = [
    ['saved', t('savedTabs', 'Saved tabs'), 'layers'],
    ['closed', t('recentlyClosed', 'Recently closed'), 'clock'],
  ];
  const moreItems = (): MenuItem[] => [
    { label: t('stats', 'Statistics'), icon: 'chart', onSelect: () => go('stats') },
    { label: t('backups', 'Backups'), icon: 'backup', onSelect: () => go('backups') },
    { label: t('importExport', 'Import and export'), icon: 'upload', onSelect: () => go('import') },
    { label: t('settings', 'Settings'), icon: 'settings', onSelect: () => go('settings') },
    'separator',
    { label: t('openSidePanel', 'Open in side panel'), icon: 'sidebar', onSelect: () => void openSidePanel() },
    { label: t('shortcuts', 'Keyboard shortcuts'), icon: 'keyboard', shortcut: '?', onSelect: onHelp },
    { label: t('whatsNew', 'What’s new'), icon: 'help', onSelect: () => go('whats-new') },
    { label: t('supportKofi', 'Support on Ko-fi'), icon: 'external', onSelect: () => void chrome.tabs.create({ url: SUPPORT_URL }) },
  ];
  const saveItems = (): MenuItem[] => [
    { label: t('saveAllTabs', 'Save all tabs in this window'), icon: 'save', onSelect: () => void save('all') },
    { label: t('saveWindowAll', 'Save this window, pinned and grouped too'), icon: 'window', onSelect: () => void save('window') },
    { label: t('saveAllWindows', 'Save tabs from all windows'), icon: 'layers', onSelect: () => void save('all-windows') },
  ];

  return (
    <header className="toolbar">
      <button type="button" className="brand" onClick={() => (go('saved'), lib.setFolder('all'))} aria-label={t('home', 'Tabula Rasa home')}>
        {t('brandMark', 'TABULA RASA')}
      </button>
      <nav className="segmented" aria-label={t('views', 'Views')}>
        {nav.map(([path, label, icon]) => (
          <button key={path} type="button" aria-current={(path === 'saved' ? inLibrary : route === path) ? 'page' : undefined} onClick={() => go(path)}>
            <Icon name={icon} size={14} /> <span className="label">{label}</span>
          </button>
        ))}
      </nav>
      {inLibrary && (
        <>
          <div className="search">
            <Icon name="search" />
            <input
              ref={searchRef}
              type="search"
              value={lib.query}
              onChange={(e) => lib.setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { lib.setQuery(''); e.currentTarget.blur(); }
              }}
              placeholder={t('searchPh', 'Search tabs…  /')}
              aria-label={t('search', 'Search')}
              title={t('searchHelp', 'Words match titles, links and notes. Try #work for a folder, @reading for a tag, is:starred, -word, "exact phrase", a|b')}
            />
          </div>
          <label className="sort">
            <span className="sr-only">{t('sortBy', 'Sort groups by')}</span>
            <Icon name="sort" size={14} />
            <select value={lib.settings.groupSort} onChange={(e) => lib.setSettings({ groupSort: e.target.value as GroupSort })}>
              {SORTS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label()}
                </option>
              ))}
            </select>
          </label>
          <IconButton aria-label={t('collapseAll', 'Collapse all groups')} title={t('collapseAll', 'Collapse all groups')} onClick={() => void actions.setAllCollapsed(visible.order.groups, true)}>
            <Icon name="collapse" />
          </IconButton>
          <IconButton aria-label={t('expandAll', 'Expand all groups')} title={t('expandAll', 'Expand all groups')} onClick={() => void actions.setAllCollapsed(visible.order.groups, false)}>
            <Icon name="expand" />
          </IconButton>
        </>
      )}
      <span className="spacer" />
      <IconButton disabled={!undo.canUndo} aria-label={undo.undoLabel ? t('undoNamed', 'Undo $1', [undo.undoLabel]) : t('undo', 'Undo')} title={undo.undoLabel ? t('undoNamed', 'Undo $1', [undo.undoLabel]) : t('undo', 'Undo')} onClick={() => void actions.undo()}>
        <Icon name="undo" />
      </IconButton>
      <IconButton disabled={!undo.canRedo} aria-label={undo.redoLabel ? t('redoNamed', 'Redo $1', [undo.redoLabel]) : t('redo', 'Redo')} title={undo.redoLabel ? t('redoNamed', 'Redo $1', [undo.redoLabel]) : t('redo', 'Redo')} onClick={() => void actions.redo()}>
        <Icon name="redo" />
      </IconButton>
      {inLibrary && (
        <IconButton on={!!(lib.settings.showLivePanel)} aria-pressed={lib.settings.showLivePanel} aria-label={t('toggleLive', 'Show or hide live tabs')} title={t('liveTabs', 'Live tabs')} onClick={() => lib.setSettings({ showLivePanel: !lib.settings.showLivePanel })}>
          <Icon name="panel" />
        </IconButton>
      )}
      <IconButton aria-label={t('commandPalette', 'Commands and search')} title={t('commandPaletteKey', 'Commands and search (Ctrl+K)')} onClick={onPalette}>
        <Icon name="keyboard" />
      </IconButton>
      <Button variant="primary" onClick={(e) => menu.open(saveItems(), e.currentTarget, t('save', 'Save'))}>
        <Icon name="save" size={14} /> <span className="label">{t('saveTabs', 'Save tabs')}</span>
      </Button>
      <IconButton aria-label={t('menu', 'Menu')} onClick={(e) => menu.open(moreItems(), e.currentTarget, t('menu', 'Menu'))}>
        <Icon name="more" />
      </IconButton>
    </header>
  );
}
