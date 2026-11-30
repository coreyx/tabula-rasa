/** Side panel: the same library in a narrow column, with a folder picker instead of the tree. */
import { useMemo } from 'react';
import { childFolders, type Id, type LibraryState } from '../../core/model';
import type { Store } from '../../core/store';
import { Icon } from '../components/Icon';
import { useMenu, type MenuItem } from '../components/Menu';
import { useToast } from '../components/Toast';
import { useUndoState } from '../hooks';
import { t } from '../i18n';
import { useActions } from '../library/actions';
import { isSpecialView, useLib, type FolderView } from '../library/context';
import { FooterTotals, GroupList } from '../library/GroupList';
import type { VisibleResult } from '../library/visible';
import { ActionBar } from './ActionBar';
import { Banners } from './Banners';
import { requestSave } from './commands';
import { LibraryShell } from './Shell';

export function SidePanel({ store }: { store: Store }) {
  return <LibraryShell store={store} surface="sidepanel">{(visible) => <SidePanelBody visible={visible} />}</LibraryShell>;
}

function folderOptions(state: LibraryState): { id: Id; label: string }[] {
  const out: { id: Id; label: string }[] = [];
  const walk = (parent: Id | null, depth: number) => {
    for (const f of childFolders(state, parent)) {
      out.push({ id: f.id, label: '  '.repeat(depth) + f.name });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const openDashboard = () => void chrome.runtime.sendMessage({ type: 'openDashboard' }).catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }));

function SidePanelBody({ visible }: { visible: VisibleResult }) {
  const lib = useLib();
  const actions = useActions();
  const menu = useMenu();
  const toast = useToast();
  const undo = useUndoState(lib.store);
  const options = useMemo(() => folderOptions(lib.state), [lib.state]);

  const save = async (mode: 'all' | 'tab' | 'all-windows') => {
    const folderId = isSpecialView(lib.folder) ? undefined : (lib.folder as Id);
    const r = await requestSave(mode, folderId ? { folderId } : {});
    if (!r.ok) toast(r.error || t('errSave', 'Couldn’t save those tabs.'), { kind: 'error' });
  };
  const saveItems = (): MenuItem[] => [
    { label: t('saveAllTabs', 'Save all tabs in this window'), icon: 'save', onSelect: () => void save('all') },
    { label: t('saveThisTab', 'Save this tab'), icon: 'plus', onSelect: () => void save('tab') },
    { label: t('saveAllWindows', 'Save tabs from all windows'), icon: 'layers', onSelect: () => void save('all-windows') },
  ];

  return (
    <div className="app sidepanel">
      <header className="toolbar">
        <span className="brand">TABULA RASA</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" disabled={!undo.canUndo} aria-label={undo.undoLabel ? t('undoNamed', 'Undo $1', [undo.undoLabel]) : t('undo', 'Undo')} title={undo.undoLabel ? t('undoNamed', 'Undo $1', [undo.undoLabel]) : t('undo', 'Undo')} onClick={() => void actions.undo()}>
          <Icon name="undo" />
        </button>
        <button type="button" className="icon-btn" aria-label={t('openDashboard', 'Open the full dashboard')} title={t('openDashboard', 'Open the full dashboard')} onClick={openDashboard}>
          <Icon name="external" />
        </button>
        <button type="button" className="btn primary small" onClick={(e) => menu.open(saveItems(), e.currentTarget, t('save', 'Save'))}>
          <Icon name="save" size={14} /> {t('save', 'Save')}
        </button>
        <div className="search">
          <Icon name="search" />
          <input type="search" value={lib.query} onChange={(e) => lib.setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && lib.setQuery('')} placeholder={t('searchShort', 'Search tabs…')} aria-label={t('search', 'Search')} />
        </div>
      </header>
      <div className="sp-folder">
        <label className="sr-only" htmlFor="sp-folder">
          {t('showFolder', 'Show folder')}
        </label>
        <select id="sp-folder" value={lib.folder} onChange={(e) => lib.setFolder(e.target.value as FolderView)}>
          <option value="all">{t('allGroups', 'All groups')}</option>
          <option value="starred">{t('starred', 'Starred')}</option>
          <option value="unfiled">{t('unfiled', 'Unfiled')}</option>
          {options.length > 0 && <option disabled>──────────</option>}
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <button type="button" className="icon-btn" aria-label={t('newFolder', 'New folder')} title={t('newFolder', 'New folder')} onClick={async () => {
          const id = await actions.createFolder(isSpecialView(lib.folder) ? null : (lib.folder as Id), undefined, { edit: false });
          if (id) lib.setFolder(id);
        }}>
          <Icon name="folderPlus" />
        </button>
      </div>
      <main className="library" id="main" aria-label={t('savedGroups', 'Saved groups')}>
        <ActionBar />
        <Banners />
        <GroupList visible={visible} />
        <FooterTotals visible={visible} />
      </main>
    </div>
  );
}
