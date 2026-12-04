/**
 * Library shell shared by the dashboard and the side panel: loads the store, owns view state, wires drag and drop
 * to the pure resolveDrop mapping, and provides every context the library components need.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { findTab, type Id } from '../../core/model';
import type { Store } from '../../core/store';
import { AgentToast } from '../components/AgentToast';
import { MenuProvider } from '../components/Menu';
import { ToastProvider, useToast } from '../components/Toast';
import { DndProvider } from '../dnd/DndProvider';
import { projectFolder, resolveDrop } from '../dnd/resolve';
import type { DragData, DropTarget } from '../dnd/types';
import { useApplyAppearance, useDebounced, useLatest, useLibrary, useSettings } from '../hooks';
import { plural, t } from '../i18n';
import { useActions } from '../library/actions';
import { emptySelection, LibraryContext, useLib, type EditTarget, type FolderView, type LibraryCtx, type Selection } from '../library/context';
import { MovePickerProvider } from '../library/MovePicker';
import { canReorder, computeVisible, type VisibleResult } from '../library/visible';
import { saveLiveDrop } from './live';

const FOLDER_KEY = 'tr:folder';

function readFolder(): FolderView {
  try {
    return (localStorage.getItem(FOLDER_KEY) as FolderView | null) ?? 'all';
  } catch {
    return 'all';
  }
}

interface ShellProps {
  store: Store;
  surface: LibraryCtx['surface'];
  children: (visible: VisibleResult) => ReactNode;
}

export function LibraryShell(props: ShellProps) {
  return (
    <ToastProvider>
      <MenuProvider>
        <ShellInner {...props} />
      </MenuProvider>
    </ToastProvider>
  );
}

function ShellInner({ store, surface, children }: ShellProps) {
  const state = useLibrary(store);
  const [settings, setSettings] = useSettings();
  useApplyAppearance(settings);
  const [folder, setFolderRaw] = useState<FolderView>(readFolder);
  const [query, setQueryRaw] = useState('');
  const [tagFilter, setTagFilter] = useState<Id[]>([]);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [selection, setSelection] = useState<Selection>(emptySelection);
  const debouncedQuery = useDebounced(query, 120);

  // A folder that no longer exists (deleted here or in another window) falls back to All groups.
  const view: FolderView = folder === 'all' || folder === 'unfiled' || folder === 'starred' || state.folders[folder] ? folder : 'all';

  const setFolder = useCallback((f: FolderView) => {
    setFolderRaw(f);
    setSelection(emptySelection());
    try {
      localStorage.setItem(FOLDER_KEY, f);
    } catch {
      /* private mode */
    }
  }, []);
  const setQuery = useCallback((q: string) => setQueryRaw(q), []);

  const visible = useMemo(
    () => computeVisible({ state, folder: view, query: debouncedQuery, tagFilter, groupSort: settings.groupSort, tabSort: settings.tabSort }),
    [state, view, debouncedQuery, tagFilter, settings.groupSort, settings.tabSort],
  );

  // Drop selected ids that no longer exist.
  useEffect(() => {
    const g = [...selection.groups].filter((id) => state.groups[id]);
    const tb = [...selection.tabs].filter((id) => findTab(state, id));
    if (g.length !== selection.groups.size || tb.length !== selection.tabs.size) setSelection({ groups: new Set(g), tabs: new Set(tb) });
  }, [state, selection]);

  const ctx = useMemo<LibraryCtx>(
    () => ({
      store,
      state,
      settings,
      setSettings,
      folder: view,
      setFolder,
      query,
      setQuery,
      tagFilter,
      setTagFilter,
      editing,
      setEditing,
      selection,
      setSelection,
      visibleOrder: visible.order,
      surface,
    }),
    [store, state, settings, setSettings, view, setFolder, query, setQuery, tagFilter, editing, selection, visible.order, surface],
  );

  return (
    <LibraryContext.Provider value={ctx}>
      <MovePickerProvider>
        <DropWiring>{children(visible)}</DropWiring>
      </MovePickerProvider>
      <AgentToast />
    </LibraryContext.Provider>
  );
}

/** Connects finished drags to library operations. Lives inside the providers so it can use toasts and actions. */
function DropWiring({ children }: { children: ReactNode }) {
  const toast = useToast();
  const actions = useActions();
  const libRef = useLatest(useLib());
  const onDrop = useCallback(
    async (active: DragData, target: DropTarget) => {
      const l = libRef.current;
      const action = resolveDrop(active, target.data, target.position, l.store.getState(), undefined, target.dx);
      if (!action) return;
      if (action.kind === 'refuse') return toast(action.message, { kind: 'error' });
      if (action.kind === 'live') {
        try {
          const r = await saveLiveDrop(l.store, action, l.settings);
          if (!r.saved) return toast(t('nothingToSave', 'Nothing there can be saved.'));
          toast(r.label, { onUndo: () => void l.store.undo() });
        } catch {
          toast(t('errSaveFailed', "Couldn't save that change. Your data wasn't changed."), { kind: 'error' });
        }
        return;
      }
      if (action.reorders && l.settings.groupSort !== 'manual' && canReorder(l.folder, 'manual', l.query)) {
        l.setSettings({ groupSort: 'manual' });
        toast(t('switchedManual', 'Switched to manual order so your arrangement sticks.'));
      }
      const ok = await actions.run(action.label, action.fn);
      if (ok && action.newGroupId) l.setEditing({ kind: 'group', id: action.newGroupId });
      if (ok) l.setSelection(emptySelection());
    },
    [libRef, toast, actions],
  );
  const projectDepth = useCallback(
    (active: DragData, target: DropTarget) => {
      if (active.type !== 'folder' || target.data.type !== 'folder' || target.position === 'inside' || target.dx === undefined) return null;
      return projectFolder(libRef.current.store.getState(), active.id, target.data.id, target.position, target.dx)?.depth ?? null;
    },
    [libRef],
  );
  return (
    <DndProvider onDrop={(a, tgt) => void onDrop(a, tgt)} renderOverlay={(a) => <DragPreview active={a} />} projectDepth={projectDepth}>
      {children}
    </DndProvider>
  );
}

function DragPreview({ active }: { active: DragData }) {
  return (
    <LibraryContext.Consumer>
      {(lib) => {
        if (!lib) return null;
        const s = lib.state;
        let label: string;
        let extra = 0;
        if (active.type === 'folder') label = s.folders[active.id]?.name ?? '';
        else if (active.type === 'group') {
          label = s.groups[active.id]?.title || t('untitled', 'Untitled');
          extra = active.ids.length - 1;
        } else if (active.type === 'tab') {
          const f = findTab(s, active.id);
          label = f?.tab.title || f?.tab.url || '';
          extra = active.ids.length - 1;
        } else if (active.type === 'liveTab') label = plural(active.tabIds.length || 1, 'tabOne', '$1 tab', 'tabMany', '$1 tabs');
        else if (active.type === 'liveGroup') label = t('tabGroup', 'Tab group');
        else label = t('wholeWindow', 'Whole window');
        return (
          <div className={'drag-preview drag-' + active.type}>
            <span className="drag-preview-label">{label}</span>
            {extra > 0 && <span className="badge">+{extra}</span>}
          </div>
        );
      }}
    </LibraryContext.Consumer>
  );
}
