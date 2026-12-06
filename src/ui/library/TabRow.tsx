/** One saved tab. The drag handle is always rendered: nothing about dragging depends on which folder is shown. */
import { memo, useCallback } from 'react';
import { domainOf, type Group, type SavedTab } from '../../core/model';
import { Icon } from '../components/Icon';
import { InlineEdit } from '../components/InlineEdit';
import { useMenu, type MenuItem } from '../components/Menu';
import { useDragItem } from '../dnd/DndProvider';
import { t } from '../i18n';
import { useActions } from './actions';
import { useLib } from './context';
import { Favicon } from './Favicon';
import { Highlight } from './Highlight';
import { useMovePicker } from './MovePicker';
import { idsFor, nextSelection, selectionAnchor } from './selection';
import { Checkbox } from '../components/Checkbox';
import { IconButton } from '../components/Button';

interface Props {
  tab: SavedTab;
  group: Group;
  index: number;
}

export const TabRow = memo(function TabRow({ tab, group }: Props) {
  const lib = useLib();
  const actions = useActions();
  const menu = useMenu();
  const picker = useMovePicker();
  const selected = lib.selection.tabs.has(tab.id);
  const ids = idsFor(lib.selection.tabs, tab.id);
  const dnd = useDragItem({ type: 'tab', id: tab.id, ids, groupId: group.id }, { type: 'tab', id: tab.id, groupId: group.id });
  const editingTitle = lib.editing?.kind === 'tab' && lib.editing.id === tab.id;
  const editingUrl = lib.editing?.kind === 'tabUrl' && lib.editing.id === tab.id;
  const title = tab.title || tab.url;

  const select = useCallback(
    (shift: boolean) => {
      lib.setSelection(nextSelection(lib.selection, 'tabs', tab.id, lib.visibleOrder.tabs, shift, selectionAnchor.get()));
      selectionAnchor.set(tab.id);
    },
    [lib, tab.id],
  );

  const items = (): MenuItem[] => {
    const many = ids.length > 1;
    const tabs = ids.map((id) => group.tabs.find((x) => x.id === id) ?? lib.state.groups[group.id]?.tabs.find((x) => x.id === id)).filter((x): x is SavedTab => !!x);
    return [
      { label: many ? t('openTabs', 'Open $1 tabs', [ids.length]) : t('open', 'Open'), icon: 'external', onSelect: () => void actions.restoreTabIds(ids) },
      { label: t('openKeep', 'Open and keep in list'), icon: 'copy', onSelect: () => void actions.restoreTabIds(ids, { keep: true }) },
      { label: t('openNewWindow', 'Open in new window'), icon: 'window', onSelect: () => void actions.restoreTabIds(ids, { asWindow: true }) },
      'separator',
      ...(!many
        ? ([
            { label: t('rename', 'Rename'), icon: 'edit', shortcut: 'F2', onSelect: () => lib.setEditing({ kind: 'tab', id: tab.id }) },
            { label: t('editLink', 'Edit link'), icon: 'link', onSelect: () => lib.setEditing({ kind: 'tabUrl', id: tab.id }) },
          ] as MenuItem[])
        : []),
      { label: tab.starred ? t('unstar', 'Unstar') : t('star', 'Star'), icon: 'star', onSelect: () => void actions.toggleTabStar(ids) },
      { label: t('moveTo', 'Move to…'), icon: 'move', shortcut: 'M', onSelect: () => picker.pickTabsDestination(ids) },
      { label: t('newGroupFromTabs', 'Move to a new group'), icon: 'plus', onSelect: () => void actions.tabsToNewGroup(ids, group.folderId) },
      { label: many ? t('duplicateTabs', 'Duplicate $1 tabs', [ids.length]) : t('duplicate', 'Duplicate'), icon: 'copy', shortcut: 'D', onSelect: () => void actions.duplicateTabs(ids) },
      {
        label: t('copy', 'Copy'),
        icon: 'copy',
        submenu: [
          { label: t('copyTitleUrl', 'Titles and links'), onSelect: () => void actions.copyTabs(tabs, 'title-url') },
          { label: t('copyUrls', 'Links only'), onSelect: () => void actions.copyTabs(tabs, 'url') },
          { label: t('copyMarkdown', 'Markdown'), onSelect: () => void actions.copyTabs(tabs, 'markdown') },
        ],
      },
      ...(!many && domainOf(tab.url)
        ? ([{ label: t('excludeSite', 'Never save $1', [domainOf(tab.url)]), icon: 'x', onSelect: () => void actions.excludeSite(domainOf(tab.url)) }] as MenuItem[])
        : []),
      'separator',
      { label: many ? t('deleteTabs', 'Delete $1 tabs', [ids.length]) : t('delete', 'Delete'), icon: 'trash', danger: true, shortcut: 'Del', onSelect: () => void actions.deleteTabs(ids) },
    ];
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') { e.preventDefault(); void actions.openTab(tab.id, e); }
    else if (e.key === 'F2') { e.preventDefault(); lib.setEditing({ kind: 'tab', id: tab.id }); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); void actions.deleteTabs(ids); }
    else if (e.key === 'x' || e.key === ' ') { e.preventDefault(); select(e.shiftKey); }
    else if (e.key === 'm') { e.preventDefault(); picker.pickTabsDestination(ids); }
    else if (e.key === 'd') { e.preventDefault(); void actions.duplicateTabs(ids); }
    else if (e.key === 's') { e.preventDefault(); void actions.toggleTabStar(ids); }
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); menu.open(items(), e.currentTarget as HTMLElement, title); }
  };

  const cls = ['tab-row', selected && 'selected', dnd.isDragging && 'dragging', dnd.indicator && 'drop-' + dnd.indicator].filter(Boolean).join(' ');
  return (
    <li
      ref={dnd.setNodeRef}
      className={cls}
      tabIndex={0}
      data-tab-id={tab.id}
      {...dnd.rowProps}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        menu.open(items(), { x: e.clientX, y: e.clientY }, title);
      }}
    >
      {dnd.handleProps && (
        <button {...dnd.handleProps} aria-label={t('dragTab', 'Drag $1', [title])} title={t('dragHint', 'Drag to move. Space to pick up with the keyboard.')}>
          <Icon name="grip" size={14} />
        </button>
      )}
      <Checkbox
        className="row-check"
        checked={selected}
        aria-label={t('selectTab', 'Select $1', [title])}
        onClick={(e) => {
          e.stopPropagation();
          select(e.shiftKey);
        }}
      />
      <Favicon url={tab.url} show={lib.settings.showFavicons} />
      <div className="tab-text">
        {editingTitle ? (
          <InlineEdit value={tab.title} editing ariaLabel={t('tabTitle', 'Tab title')} onCommit={(v) => (lib.setEditing(null), void actions.renameTab(tab.id, v))} onCancel={() => lib.setEditing(null)} />
        ) : editingUrl ? (
          <InlineEdit value={tab.url} editing ariaLabel={t('tabLink', 'Link')} onCommit={(v) => (lib.setEditing(null), v.trim() && void actions.editTabUrl(tab.id, v.trim()))} onCancel={() => lib.setEditing(null)} />
        ) : (
          <a
            className="tab-title"
            href={tab.url}
            title={tab.url}
            draggable={false}
            onClick={(e) => {
              e.preventDefault();
              if (e.shiftKey && !e.ctrlKey && !e.metaKey) return select(true);
              void actions.openTab(tab.id, e);
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              e.preventDefault();
              void actions.openTab(tab.id, e);
            }}
            onDoubleClick={(e) => {
              e.preventDefault();
              lib.setEditing({ kind: 'tab', id: tab.id });
            }}
          >
            <Highlight text={title} query={lib.query} />
          </a>
        )}
        {!editingTitle && !editingUrl && lib.surface !== 'popup' && (
          <span className="tab-domain">
            <Highlight text={domainOf(tab.url)} query={lib.query} />
          </span>
        )}
      </div>
      {tab.pinned && <Icon name="lock" size={12} title={t('pinnedTab', 'Was pinned')} />}
      <span className="row-actions">
        <IconButton on={!!(tab.starred)} aria-pressed={!!tab.starred} aria-label={tab.starred ? t('unstar', 'Unstar') : t('star', 'Star')} onClick={() => void actions.toggleTabStar([tab.id])}>
          <Icon name="star" size={14} filled={tab.starred} />
        </IconButton>
        <IconButton aria-label={t('moreFor', 'More for $1', [title])} onClick={(e) => menu.open(items(), e.currentTarget, title)}>
          <Icon name="more" size={14} />
        </IconButton>
        <IconButton danger aria-label={t('deleteNamed', 'Delete $1', [title])} onClick={() => void actions.deleteTabs([tab.id])}>
          <Icon name="x" size={14} />
        </IconButton>
      </span>
    </li>
  );
});
