/** Bulk actions for the current selection (REQ-9). Shown only while something is selected. */
import type { SavedTab } from '../../core/model';
import { Icon } from '../components/Icon';
import { useMenu, type MenuItem } from '../components/Menu';
import { plural, t } from '../i18n';
import { useActions } from '../library/actions';
import { emptySelection, useLib } from '../library/context';
import { useMovePicker } from '../library/MovePicker';
import { Button, IconButton } from '../components/Button';

export function ActionBar() {
  const lib = useLib();
  const actions = useActions();
  const picker = useMovePicker();
  const menu = useMenu();
  const groups = [...lib.selection.groups];
  const tabIds = [...lib.selection.tabs];
  if (!groups.length && !tabIds.length) return null;
  const isGroups = groups.length > 0;
  const n = isGroups ? groups.length : tabIds.length;
  const label = isGroups ? plural(n, 'groupSelOne', '$1 group selected', 'groupSelMany', '$1 groups selected') : plural(n, 'tabSelOne', '$1 tab selected', 'tabSelMany', '$1 tabs selected');
  const selectedTabs = (): SavedTab[] =>
    isGroups
      ? groups.flatMap((id) => lib.state.groups[id]?.tabs ?? [])
      : Object.values(lib.state.groups).flatMap((g) => g.tabs.filter((x) => lib.selection.tabs.has(x.id)));
  const selectAll = () =>
    lib.setSelection(isGroups ? { groups: new Set(lib.visibleOrder.groups), tabs: new Set() } : { groups: new Set(), tabs: new Set(lib.visibleOrder.tabs) });

  const more = (): MenuItem[] => [
    ...(isGroups
      ? ([
          { label: t('restoreKeep', 'Restore and keep'), icon: 'copy', onSelect: () => void actions.restoreGroups(groups, { keep: true }) },
          { label: t('restoreWindow', 'Restore in new window'), icon: 'window', onSelect: () => void actions.restoreGroups(groups, { asWindow: true }) },
          { label: t('star', 'Star'), icon: 'star', onSelect: () => void actions.toggleStar(groups) },
          { label: t('lock', 'Lock'), icon: 'lock', onSelect: () => void actions.toggleLock(groups) },
          {
            label: t('tags', 'Tags'),
            icon: 'tag',
            submenu: Object.values(lib.state.tags)
              .sort((a, b) => a.order - b.order)
              .map((tag) => ({ label: tag.name, checked: groups.every((id) => lib.state.groups[id]?.tagIds.includes(tag.id)), onSelect: () => void actions.toggleTag(groups, tag.id) })),
          },
        ] as MenuItem[])
      : ([
          { label: t('star', 'Star'), icon: 'star', onSelect: () => void actions.toggleTabStar(tabIds) },
          { label: t('openKeep', 'Open and keep in list'), icon: 'copy', onSelect: () => void actions.restoreTabIds(tabIds, { keep: true }) },
        ] as MenuItem[])),
    {
      label: t('copy', 'Copy'),
      icon: 'copy',
      submenu: [
        { label: t('copyTitleUrl', 'Titles and links'), onSelect: () => void actions.copyTabs(selectedTabs(), 'title-url') },
        { label: t('copyUrls', 'Links only'), onSelect: () => void actions.copyTabs(selectedTabs(), 'url') },
        { label: t('copyMarkdown', 'Markdown'), onSelect: () => void actions.copyTabs(selectedTabs(), 'markdown') },
      ],
    },
  ];

  return (
    <div className="action-bar" role="toolbar" aria-label={t('bulkActions', 'Actions for selection')}>
      <strong aria-live="polite">{label}</strong>
      <Button size="sm" onClick={selectAll}>
        {t('selectAllVisible', 'Select all')}
      </Button>
      <span className="spacer" />
      <Button variant="primary" size="sm" onClick={() => void (isGroups ? actions.restoreGroups(groups) : actions.restoreTabIds(tabIds))}>
        <Icon name="restore" size={14} /> {isGroups ? t('restore', 'Restore') : t('open', 'Open')}
      </Button>
      <Button size="sm" onClick={() => (isGroups ? picker.pickGroupsDestination(groups) : picker.pickTabsDestination(tabIds))}>
        <Icon name="move" size={14} /> {t('moveTo', 'Move to…')}
      </Button>
      {isGroups && groups.length > 1 && (
        <Button size="sm" onClick={() => void actions.mergeGroups(groups[0], groups.slice(1)).then(() => lib.setSelection(emptySelection()))}>
          <Icon name="merge" size={14} /> {t('merge', 'Merge')}
        </Button>
      )}
      {!isGroups && (
        <Button size="sm" onClick={() => void actions.duplicateTabs(tabIds)}>
          <Icon name="copy" size={14} /> {t('duplicate', 'Duplicate')}
        </Button>
      )}
      {!isGroups && (
        <Button size="sm" onClick={() => void actions.tabsToNewGroup(tabIds, lib.folder === 'all' || lib.folder === 'unfiled' || lib.folder === 'starred' ? null : lib.folder)}>
          <Icon name="plus" size={14} /> {t('newGroupFromTabs', 'Move to a new group')}
        </Button>
      )}
      <Button size="sm" onClick={(e) => menu.open(more(), e.currentTarget, label)}>
        <Icon name="more" size={14} /> {t('more', 'More')}
      </Button>
      <Button variant="danger-quiet" size="sm" onClick={() => void (isGroups ? actions.deleteGroups(groups) : actions.deleteTabs(tabIds))}>
        <Icon name="trash" size={14} /> {t('delete', 'Delete')}
      </Button>
      <IconButton aria-label={t('clearSelection', 'Clear selection')} onClick={() => lib.setSelection(emptySelection())}>
        <Icon name="x" />
      </IconButton>
    </div>
  );
}
