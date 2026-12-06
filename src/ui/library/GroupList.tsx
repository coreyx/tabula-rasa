/** The main column: breadcrumb and subfolders, a "new group" drop zone, the groups, and an end zone. */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { childFolders, folderPath, type Id } from '../../core/model';
import { Icon } from '../components/Icon';
import { useDragItem, useDropZone } from '../dnd/DndProvider';
import { plural, t } from '../i18n';
import { useActions } from './actions';
import { isSpecialView, useLib } from './context';
import { GroupCard } from './GroupCard';
import type { VisibleResult } from './visible';
import { Button, IconButton } from '../components/Button';
import { InlineEdit } from '../components/InlineEdit';

export function GroupList({ visible }: { visible: VisibleResult }) {
  const lib = useLib();
  const actions = useActions();
  const folderId: Id | null = isSpecialView(lib.folder) ? null : lib.folder;
  const dropFolder = lib.folder === 'all' || lib.folder === 'starred' ? null : folderId;
  const showFolder = lib.folder === 'all' || lib.folder === 'starred' || visible.includesSubfolders;
  const searching = !!lib.query.trim();
  const shown = useProgressive(visible, lib.folder + '\u0000' + lib.query);

  return (
    <div className="group-list">
      <Breadcrumb />
      {!searching && <NewGroupZone folderId={dropFolder} />}
      {visible.groups.slice(0, shown.count).map((v) => (
        <GroupCard key={v.group.id} group={v.group} tabs={v.tabs} narrowed={v.narrowed} showFolder={showFolder} />
      ))}
      {shown.count < visible.groups.length && (
        <div ref={shown.sentinel} className="load-more">
          <Button onClick={shown.more}>
            {plural(visible.groups.length - shown.count, 'showMoreOne', 'Show $1 more group', 'showMore', 'Show $1 more groups')}
          </Button>
        </div>
      )}
      {!visible.groups.length && (
        <div className="empty-state">
          {searching ? (
            <>
              <p>{t('noResults', 'Nothing matches “$1”.', [lib.query.trim()])}</p>
              <Button onClick={() => lib.setQuery('')}>
                {t('clearSearch', 'Clear search')}
              </Button>
            </>
          ) : lib.tagFilter.length ? (
            <>
              <p>{t('noTagResults', 'No groups have these tags here.')}</p>
              <Button onClick={() => lib.setTagFilter([])}>
                {t('clearTags', 'Clear tag filter')}
              </Button>
            </>
          ) : (
            <>
              <p>{lib.folder === 'starred' ? t('noStarred', 'Star a group or tab to see it here.') : t('emptyFolder', 'No groups here yet.')}</p>
              <p className="muted">{t('emptyHint', 'Save your open tabs with the toolbar button, or drag groups in from another folder.')}</p>
              {lib.folder !== 'starred' && (
                <Button onClick={() => void actions.createGroup(dropFolder)}>
                  <Icon name="plus" /> {t('newEmptyGroup', 'New empty group')}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {!searching && <EndZone folderId={dropFolder} />}
    </div>
  );
}

/** Tabs rendered in the first pass: a couple of screens' worth, so the first paint stays well under budget (REQ-26). */
const FIRST_BUDGET = 400;
/** Tabs added each time the end of the rendered list nears the viewport. */
const TAB_BUDGET = 1500;

/**
 * Renders large libraries in slices so the first paint stays fast: groups up to about TAB_BUDGET tabs, then another
 * slice each time the sentinel nears the viewport. Resets when the folder or search changes.
 */
function useProgressive(visible: VisibleResult, resetKey: string) {
  const [budget, setBudget] = useState(FIRST_BUDGET);
  const sentinelEl = useRef<HTMLDivElement | null>(null);
  useEffect(() => setBudget(FIRST_BUDGET), [resetKey]);
  const count = useMemo(() => {
    let tabs = 0;
    let i = 0;
    for (; i < visible.groups.length; i++) {
      tabs += Math.max(1, visible.groups[i].group.collapsed ? 1 : visible.groups[i].tabs.length);
      if (tabs > budget && i >= 10) break;
    }
    return Math.min(visible.groups.length, i + 1);
  }, [visible.groups, budget]);
  const more = () => setBudget((b) => b + TAB_BUDGET);
  const [observer] = useState(() =>
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setBudget((b) => b + TAB_BUDGET), { rootMargin: '800px' }),
  );
  useEffect(() => () => observer?.disconnect(), [observer]);
  const sentinel = (el: HTMLDivElement | null) => {
    if (sentinelEl.current) observer?.unobserve(sentinelEl.current);
    sentinelEl.current = el;
    if (el) observer?.observe(el);
  };
  return { count, more, sentinel };
}

function Breadcrumb() {
  const lib = useLib();
  const actions = useActions();
  if (isSpecialView(lib.folder)) {
    const label = lib.folder === 'all' ? t('allGroups', 'All groups') : lib.folder === 'unfiled' ? t('unfiled', 'Unfiled') : t('starred', 'Starred');
    return (
      <div className="crumbs">
        <h2>{label}</h2>
        <NewGroupButton folderId={null} />
      </div>
    );
  }
  const path = folderPath(lib.state, lib.folder);
  const subs = childFolders(lib.state, lib.folder);
  return (
    <div className="crumbs">
      <nav aria-label={t('folderPath', 'Folder path')}>
        {path.map((f, i) => (
          <span key={f.id}>
            {i > 0 && <span className="sep">/</span>}
            {i < path.length - 1 ? (
              <button type="button" className="link-btn" onClick={() => lib.setFolder(f.id)}>
                {f.name}
              </button>
            ) : (
              <CurrentFolderName id={f.id} name={f.name} />
            )}
          </span>
        ))}
      </nav>
      {subs.length > 0 && (
        <div className="subfolders" aria-label={t('subfolders', 'Subfolders')}>
          {subs.map((f) => (
            <SubfolderChip key={f.id} id={f.id} name={f.name} />
          ))}
        </div>
      )}
      <NewGroupButton folderId={lib.folder} />
      <Button variant="ghost" size="sm" onClick={() => void actions.createFolder(lib.folder as Id)}>
        <Icon name="folderPlus" size={14} /> {t('newSubfolder', 'New subfolder')}
      </Button>
    </div>
  );
}

/**
 * "New group": makes an empty group in the open folder (Unfiled from All groups and Unfiled) and opens its title for
 * editing. Starred has no place to file a group, and a search narrows the list, so it is hidden in both.
 */
function NewGroupButton({ folderId }: { folderId: Id | null }) {
  const lib = useLib();
  const actions = useActions();
  if (lib.folder === 'starred' || lib.query.trim()) return null;
  return (
    <Button variant="ghost" size="sm" onClick={() => void actions.createGroup(folderId)}>
      <Icon name="plus" size={14} /> {t('newGroup', 'New group')}
    </Button>
  );
}

/**
 * The open folder's name at the end of the path, renamed in place by double-click or the pencil button beside it.
 * It edits here rather than in the folder tree, which may be scrolled away, inside a collapsed parent, or absent, as
 * in the side panel. The heading takes focus back after Enter or Esc (it's the editor's nearest `[tabindex]` host).
 */
function CurrentFolderName({ id, name }: { id: Id; name: string }) {
  const lib = useLib();
  const actions = useActions();
  const editing = lib.editing?.kind === 'folderHeading' && lib.editing.id === id;
  const startEditing = () => lib.setEditing({ kind: 'folderHeading', id });
  return (
    <h2 className="crumb-current" tabIndex={-1}>
      {editing ? (
        <InlineEdit
          value={name}
          editing
          ariaLabel={t('folderName', 'Folder name')}
          className="crumb-edit"
          onCommit={(v) => {
            lib.setEditing(null);
            void actions.renameFolder(id, v);
          }}
          onCancel={() => lib.setEditing(null)}
        />
      ) : (
        <>
          <span onDoubleClick={startEditing} title={t('renameHint', 'Double-click to rename')}>
            {name}
          </span>
          <IconButton className="crumb-rename" aria-label={t('renameNamed', 'Rename $1', [name])} title={t('renameFolder', 'Rename folder')} onClick={startEditing}>
            <Icon name="edit" size={14} />
          </IconButton>
        </>
      )}
    </h2>
  );
}

/** Subfolder chips are drop targets too, so groups can go one level down without the sidebar. */
const SubfolderChip = memo(function SubfolderChip({ id, name }: { id: Id; name: string }) {
  const lib = useLib();
  const dnd = useDragItem({ type: 'folder', id }, { type: 'folder', id });
  return (
    <button
      ref={dnd.setNodeRef}
      type="button"
      className={'chip' + (dnd.indicator ? ' drop-inside' : '')}
      {...dnd.rowProps}
      onClick={() => lib.setFolder(id)}
    >
      <Icon name="folder" size={14} /> {name}
    </button>
  );
});

function NewGroupZone({ folderId }: { folderId: Id | null }) {
  const z = useDropZone({ type: 'newGroup', folderId });
  return (
    <div ref={z.setNodeRef} className={'drop-zone new-group' + (z.visible ? ' visible' : '') + (z.indicator ? ' over' : '')} aria-hidden={!z.visible}>
      <Icon name="plus" /> {t('dropNewGroup', 'Drop tabs here to make a new group')}
    </div>
  );
}

function EndZone({ folderId }: { folderId: Id | null }) {
  const z = useDropZone({ type: 'groupListEnd', folderId });
  return <div ref={z.setNodeRef} className={'drop-zone list-end' + (z.visible ? ' visible' : '') + (z.indicator ? ' over' : '')} aria-hidden />;
}

export function FooterTotals({ visible }: { visible: VisibleResult }) {
  return (
    <p className="footer-totals" aria-live="polite">
      {plural(visible.groups.length, 'groupOne', '$1 group', 'groupMany', '$1 groups')} · {plural(visible.tabCount, 'tabOne', '$1 tab', 'tabMany', '$1 tabs')}
    </p>
  );
}
