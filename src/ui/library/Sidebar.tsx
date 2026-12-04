import { memo, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { childFolders, descendantFolderIds, folderCounts, groupsInFolder, type Folder, type Id, type LibraryState } from '../../core/model';
import { foldText } from '../../core/search';
import { Icon } from '../components/Icon';
import { InlineEdit } from '../components/InlineEdit';
import { useMenu, type MenuItem } from '../components/Menu';
import { useDragItem, useDropZone } from '../dnd/DndProvider';
import { t } from '../i18n';
import { useActions } from './actions';
import { useLib } from './context';
import { useMovePicker } from './MovePicker';
import { IconButton } from '../components/Button';

export const FOLDER_COLORS = ['#2f5bff', '#12805c', '#d92d20', '#e8a400', '#8b5cf6', '#0e9aa7', '#f97316', '#db2777', '#6b7280'];

interface FlatFolder {
  folder: Folder;
  depth: number;
  hasChildren: boolean;
}

function flatten(state: LibraryState, filter: string): FlatFolder[] {
  const out: FlatFolder[] = [];
  const f = foldText(filter.trim());
  let keep: Set<Id> | null = null;
  if (f) {
    keep = new Set();
    for (const folder of Object.values(state.folders)) {
      const nameHit = foldText(folder.name).includes(f);
      const groupHit = !nameHit && groupsInFolder(state, folder.id).some((g) => foldText(g.title).includes(f));
      if (nameHit || groupHit) {
        let cur: Folder | undefined = folder;
        while (cur && !keep.has(cur.id)) {
          keep.add(cur.id);
          cur = cur.parentId ? state.folders[cur.parentId] : undefined;
        }
      }
    }
  }
  const walk = (parentId: Id | null, depth: number) => {
    for (const folder of childFolders(state, parentId)) {
      if (keep && !keep.has(folder.id)) continue;
      const kids = childFolders(state, folder.id);
      out.push({ folder, depth, hasChildren: kids.length > 0 });
      if (kids.length && (!folder.collapsed || keep)) walk(folder.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function Sidebar() {
  const lib = useLib();
  const actions = useActions();
  const { state } = lib;
  const [filter, setFilter] = useState('');
  const flat = useMemo(() => flatten(state, filter), [state, filter]);
  const treeRef = useRef<HTMLDivElement>(null);
  const totals = useMemo(() => {
    let tabs = 0;
    let unfiledGroups = 0;
    let unfiledTabs = 0;
    let starred = 0;
    let starredTabs = 0;
    for (const g of Object.values(state.groups)) {
      tabs += g.tabs.length;
      const st = g.tabs.filter((x) => x.starred).length;
      if (g.starred || st) {
        starred++;
        starredTabs += g.starred ? g.tabs.length : st;
      }
      if (!g.folderId) {
        unfiledGroups++;
        unfiledTabs += g.tabs.length;
      }
    }
    return { groups: Object.keys(state.groups).length, tabs, unfiledGroups, unfiledTabs, starred, starredTabs };
  }, [state.groups]);

  const focusRow = (delta: number) => {
    const rows = [...(treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    rows[Math.max(0, Math.min(rows.length - 1, i + delta))]?.focus();
  };

  return (
    <nav className="sidebar" aria-label={t('folders', 'Folders')}>
      <div className="sidebar-head">
        <span className="label">{t('folders', 'Folders')}</span>
        <IconButton title={t('newFolderTip', 'New folder (N)')} aria-label={t('newFolder', 'New folder')} onClick={() => void actions.createFolder(null)}>
          <Icon name="folderPlus" />
        </IconButton>
      </div>
      <div className="sidebar-filter">
        <Icon name="search" size={14} />
        <input
          type="search"
          value={filter}
          placeholder={t('filterFolders', 'Filter folders and groups')}
          aria-label={t('filterFolders', 'Filter folders and groups')}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setFilter('');
            if (e.key === 'ArrowDown') { e.preventDefault(); treeRef.current?.querySelector<HTMLElement>('[role="treeitem"]')?.focus(); }
          }}
        />
      </div>
      <div
        ref={treeRef}
        className="tree"
        role="tree"
        aria-label={t('folders', 'Folders')}
        onKeyDown={(e) => {
          if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
          if (e.key === 'ArrowDown' && !e.altKey) { e.preventDefault(); focusRow(1); }
          if (e.key === 'ArrowUp' && !e.altKey) { e.preventDefault(); focusRow(-1); }
        }}
      >
        <SpecialRow kind="all" label={t('allGroups', 'All groups')} count={totals.groups} tabs={totals.tabs} />
        <UnfiledRow count={totals.unfiledGroups} tabs={totals.unfiledTabs} />
        <SpecialRow kind="starred" label={t('starred', 'Starred')} count={totals.starred} tabs={totals.starredTabs} />
        <div className="tree-sep" />
        {flat.map((f, i) => (
          <FolderRow key={f.folder.id} item={f} prev={flat[i - 1]} />
        ))}
        {!flat.length && !filter && (
          <button type="button" className="tree-empty" onClick={() => void actions.createFolder(null)}>
            <Icon name="folderPlus" /> {t('createFirstFolder', 'Create a folder')}
          </button>
        )}
        {!flat.length && filter && <p className="muted pad">{t('noFolderMatch', 'No folders match.')}</p>}
        <RootZone />
      </div>
    </nav>
  );
}

/**
 * The Unfiled row, the only special row that takes drops: a group or tab dropped on it moves out of its folder. It
 * alone registers the drop zone, so the All groups and Starred rows add no empty drop targets.
 */
function UnfiledRow({ count, tabs }: { count: number; tabs: number }) {
  const drop = useDropZone({ type: 'unfiled' });
  return <SpecialRow kind="unfiled" label={t('unfiled', 'Unfiled')} count={count} tabs={tabs} dropRef={drop.setNodeRef} dropping={!!drop.indicator} />;
}

/**
 * One of the fixed rows above the folders (All groups, Unfiled, Starred). `dropRef` and `dropping` come from the
 * caller when the row is a drop target, so only the row that takes drops registers one.
 */
function SpecialRow({
  kind,
  label,
  count,
  tabs,
  dropRef,
  dropping = false,
}: {
  kind: 'all' | 'unfiled' | 'starred';
  label: string;
  count: number;
  tabs: number;
  dropRef?: (el: HTMLElement | null) => void;
  dropping?: boolean;
}) {
  const lib = useLib();
  const active = lib.folder === kind && !lib.query;
  return (
    <div
      ref={dropRef}
      role="treeitem"
      aria-selected={active}
      tabIndex={0}
      className={'tree-row special' + (active ? ' active' : '') + (dropping ? ' drop-inside' : '')}
      onClick={() => {
        lib.setFolder(kind);
        lib.setQuery('');
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); lib.setFolder(kind); lib.setQuery(''); }
      }}
      title={t('countTitle', '$1 groups, $2 tabs', [count, tabs])}
    >
      <span className="tree-indent" />
      <Icon name={kind === 'all' ? 'layers' : kind === 'starred' ? 'star' : 'inbox'} />
      <span className="tree-name">{label}</span>
      <span className="tree-count">{tabs.toLocaleString()}</span>
    </div>
  );
}

function RootZone() {
  const z = useDropZone({ type: 'folderRoot' });
  return (
    <div ref={z.setNodeRef} className={'root-zone' + (z.visible ? ' visible' : '') + (z.indicator ? ' over' : '')} aria-hidden={!z.visible}>
      {z.visible && t('dropTopLevel', 'Drop here for top level')}
    </div>
  );
}

const FolderRow = memo(function FolderRow({ item, prev }: { item: FlatFolder; prev?: FlatFolder }) {
  const lib = useLib();
  const actions = useActions();
  const menu = useMenu();
  const picker = useMovePicker();
  const { folder, depth, hasChildren } = item;
  const { state } = lib;
  const editing = lib.editing?.kind === 'folder' && lib.editing.id === folder.id;
  const active = lib.folder === folder.id && !lib.query;
  const dnd = useDragItem({ type: 'folder', id: folder.id }, { type: 'folder', id: folder.id });
  const dropDepth = dnd.dropDepth;
  const counts = useMemo(() => folderCounts(state, folder.id), [state, folder.id]);

  const items = (): MenuItem[] => [
    { label: t('rename', 'Rename'), icon: 'edit', shortcut: 'F2', onSelect: () => lib.setEditing({ kind: 'folder', id: folder.id }) },
    { label: t('newSubfolder', 'New subfolder'), icon: 'folderPlus', onSelect: () => void actions.createFolder(folder.id) },
    { label: t('newGroupHere', 'New empty group here'), icon: 'plus', onSelect: () => (lib.setFolder(folder.id), void actions.createGroup(folder.id)) },
    {
      label: t('color', 'Colour'),
      icon: 'tag',
      submenu: [
        { label: t('noColor', 'None'), checked: !folder.color, onSelect: () => void actions.setFolderColor(folder.id, undefined) },
        ...FOLDER_COLORS.map((c, i) => ({ label: COLOR_NAMES[i], checked: folder.color === c, onSelect: () => void actions.setFolderColor(folder.id, c) })),
      ],
    },
    { label: t('moveTo', 'Move to…'), icon: 'move', shortcut: 'M', onSelect: () => picker.pickFolderDestination(folder.id) },
    'separator',
    ...(hasChildren
      ? [{ label: folder.collapsed ? t('expand', 'Expand') : t('collapse', 'Collapse'), icon: (folder.collapsed ? 'expand' : 'collapse') as 'expand', onSelect: () => void actions.toggleFolder(folder.id) }]
      : []),
    { label: t('deleteFolderKeep', 'Delete folder, keep its groups'), icon: 'trash', onSelect: () => void actions.deleteFolder(folder.id, 'keep') },
    { label: t('deleteFolderAll', 'Delete folder and its groups'), icon: 'trash', danger: true, onSelect: () => void actions.deleteFolder(folder.id, 'delete') },
  ];

  const onKeyDown = (e: KeyboardEvent) => {
    if (editing) return;
    const siblings = childFolders(state, folder.parentId);
    const idx = siblings.findIndex((s) => s.id === folder.id);
    if (e.key === 'F2' || (e.key === 'Enter' && e.altKey)) {
      e.preventDefault();
      lib.setEditing({ kind: 'folder', id: folder.id });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      lib.setFolder(folder.id);
      lib.setQuery('');
    } else if (e.altKey && e.key === 'ArrowUp' && idx > 0) {
      e.preventDefault();
      void actions.moveFolder(folder.id, folder.parentId, idx - 1);
    } else if (e.altKey && e.key === 'ArrowDown' && idx < siblings.length - 1) {
      e.preventDefault();
      void actions.moveFolder(folder.id, folder.parentId, idx + 1);
    } else if (e.altKey && e.key === 'ArrowRight' && idx > 0) {
      e.preventDefault(); // nest into the folder above
      void actions.moveFolder(folder.id, siblings[idx - 1].id);
    } else if (e.altKey && e.key === 'ArrowLeft' && folder.parentId) {
      e.preventDefault(); // move out one level, right after the parent
      const parent = state.folders[folder.parentId];
      const pSiblings = childFolders(state, parent.parentId);
      void actions.moveFolder(folder.id, parent.parentId, pSiblings.findIndex((s) => s.id === parent.id) + 1);
    } else if (e.key === 'ArrowRight' && hasChildren && folder.collapsed) {
      e.preventDefault();
      void actions.toggleFolder(folder.id);
    } else if (e.key === 'ArrowLeft' && hasChildren && !folder.collapsed) {
      e.preventDefault();
      void actions.toggleFolder(folder.id);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      void actions.deleteFolder(folder.id, 'keep');
    } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      picker.pickFolderDestination(folder.id);
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      menu.open(items(), e.currentTarget as HTMLElement, folder.name);
    }
  };

  void prev;
  const cls =
    'tree-row' +
    (active ? ' active' : '') +
    (dnd.isDragging ? ' dragging' : '') +
    (dnd.indicator ? ' drop-' + dnd.indicator : '');
  return (
    <div
      ref={dnd.setNodeRef}
      {...dnd.rowProps}
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={hasChildren ? !folder.collapsed : undefined}
      aria-selected={active}
      tabIndex={0}
      className={cls}
      style={{ ['--depth' as string]: depth, ...(dropDepth === null ? {} : { ['--drop-depth' as string]: dropDepth }) }}
      data-drop-depth={dropDepth ?? undefined}
      onClick={() => {
        if (editing) return;
        lib.setFolder(folder.id);
        lib.setQuery('');
      }}
      onDoubleClick={() => lib.setEditing({ kind: 'folder', id: folder.id })}
      onContextMenu={(e: MouseEvent) => {
        e.preventDefault();
        menu.open(items(), { x: e.clientX, y: e.clientY }, folder.name);
      }}
      onKeyDown={onKeyDown}
      title={t('countTitle', '$1 groups, $2 tabs', [counts.groups, counts.tabs])}
    >
      <button {...dnd.handleProps!} aria-label={t('dragFolder', 'Drag to move or nest $1', [folder.name])} title={t('dragTip', 'Drag to move. Space to pick up with the keyboard.')}>
        <Icon name="grip" size={14} />
      </button>
      <span className="tree-indent" />
      {hasChildren ? (
        <IconButton
         
          className="tree-chevron"
          tabIndex={-1}
          aria-label={folder.collapsed ? t('expand', 'Expand') : t('collapse', 'Collapse')}
          onClick={(e) => {
            e.stopPropagation();
            void actions.toggleFolder(folder.id);
          }}
        >
          <Icon name={folder.collapsed ? 'chevronRight' : 'chevronDown'} size={14} />
        </IconButton>
      ) : (
        <span className="tree-chevron" />
      )}
      <span className="folder-icon" style={folder.color ? { color: folder.color } : undefined}>
        <Icon name={active ? 'folderOpen' : 'folder'} filled={!!folder.color} />
      </span>
      {editing ? (
        <InlineEdit
          value={folder.name}
          editing
          ariaLabel={t('folderName', 'Folder name')}
          className="tree-name"
          onCommit={(v) => {
            lib.setEditing(null);
            void actions.renameFolder(folder.id, v);
          }}
          onCancel={() => lib.setEditing(null)}
        />
      ) : (
        <span className="tree-name">{folder.name}</span>
      )}
      <span className="tree-count">{counts.tabs.toLocaleString()}</span>
      <IconButton
       
        className="row-more"
        aria-label={t('folderActions', 'Actions for $1', [folder.name])}
        onClick={(e) => {
          e.stopPropagation();
          menu.open(items(), e.currentTarget, folder.name);
        }}
      >
        <Icon name="more" />
      </IconButton>
    </div>
  );
});

const COLOR_NAMES = [
  t('colorBlue', 'Blue'),
  t('colorGreen', 'Green'),
  t('colorRed', 'Red'),
  t('colorYellow', 'Yellow'),
  t('colorPurple', 'Purple'),
  t('colorTeal', 'Teal'),
  t('colorOrange', 'Orange'),
  t('colorPink', 'Pink'),
  t('colorGrey', 'Grey'),
];

export function isInside(state: LibraryState, folderId: Id, ancestorId: Id) {
  return descendantFolderIds(state, ancestorId).has(folderId);
}
