/** A saved group: header (handle, title, meta, actions), optional note, and its tabs. */
import { memo, useCallback } from 'react';
import type { Group, Id, SavedTab } from '../../core/model';
import { formatGroupDate } from '../../core/sort';
import { Icon } from '../components/Icon';
import { InlineEdit } from '../components/InlineEdit';
import { useMenu, type MenuItem } from '../components/Menu';
import { useDragItem, useDropZone } from '../dnd/DndProvider';
import { plural, t } from '../i18n';
import { useActions } from './actions';
import { useLib } from './context';
import { Highlight } from './Highlight';
import { useMovePicker } from './MovePicker';
import { idsFor, nextSelection, selectionAnchor } from './selection';
import { TabRow } from './TabRow';

interface Props {
  group: Group;
  tabs: SavedTab[];
  narrowed: boolean;
  showFolder: boolean;
}

const DATE_LABELS = () => ({ today: t('today', 'Today'), yesterday: t('yesterday', 'Yesterday') });

export const GroupCard = memo(function GroupCard({ group, tabs, narrowed, showFolder }: Props) {
  const lib = useLib();
  const actions = useActions();
  const menu = useMenu();
  const picker = useMovePicker();
  const selected = lib.selection.groups.has(group.id);
  const ids = idsFor(lib.selection.groups, group.id);
  const dnd = useDragItem({ type: 'group', id: group.id, ids }, { type: 'group', id: group.id });
  const editingTitle = lib.editing?.kind === 'group' && lib.editing.id === group.id;
  const editingNote = lib.editing?.kind === 'note' && lib.editing.id === group.id;
  const title = group.title || t('untitled', 'Untitled');
  const collapsed = !!group.collapsed && !lib.query.trim();
  const searching = !!lib.query.trim();

  const select = useCallback(
    (shift: boolean) => {
      lib.setSelection(nextSelection(lib.selection, 'groups', group.id, lib.visibleOrder.groups, shift, selectionAnchor.get()));
      selectionAnchor.set(group.id);
    },
    [lib, group.id],
  );

  const tagItems = (): MenuItem[] => {
    const tags = Object.values(lib.state.tags).sort((a, b) => a.order - b.order);
    return [
      ...tags.map((tag) => ({ label: tag.name, checked: group.tagIds.includes(tag.id), onSelect: () => void actions.toggleTag(ids, tag.id) })),
      'separator' as const,
      {
        label: t('newTag', 'New tag…'),
        icon: 'plus' as const,
        onSelect: async () => {
          const name = window.prompt(t('newTagPrompt', 'Tag name'))?.trim();
          if (!name) return;
          const id = await actions.createTag(name, '#64748b');
          if (id) await actions.toggleTag(ids, id);
        },
      },
    ];
  };

  const items = (): MenuItem[] => {
    const many = ids.length > 1;
    return [
      { label: many ? t('restoreGroups', 'Restore $1 groups', [ids.length]) : t('restore', 'Restore'), icon: 'restore', onSelect: () => void actions.restoreGroups(ids) },
      { label: t('restoreKeep', 'Restore and keep'), icon: 'copy', onSelect: () => void actions.restoreGroups(ids, { keep: true }) },
      { label: t('restoreWindow', 'Restore in new window'), icon: 'window', onSelect: () => void actions.restoreGroups(ids, { asWindow: true }) },
      'separator',
      ...(!many
        ? ([
            { label: t('rename', 'Rename'), icon: 'edit', shortcut: 'F2', onSelect: () => lib.setEditing({ kind: 'group', id: group.id }) },
            { label: group.note ? t('editNote', 'Edit note') : t('addNote', 'Add note'), icon: 'note', shortcut: 'N', onSelect: () => lib.setEditing({ kind: 'note', id: group.id }) },
          ] as MenuItem[])
        : []),
      { label: t('tags', 'Tags'), icon: 'tag', submenu: tagItems() },
      { label: group.starred ? t('unstar', 'Unstar') : t('star', 'Star'), icon: 'star', shortcut: 'S', onSelect: () => void actions.toggleStar(ids) },
      { label: group.locked ? t('unlock', 'Unlock') : t('lock', 'Lock'), icon: group.locked ? 'unlock' : 'lock', shortcut: 'L', onSelect: () => void actions.toggleLock(ids) },
      { label: t('moveTo', 'Move to…'), icon: 'move', shortcut: 'M', onSelect: () => picker.pickGroupsDestination(ids) },
      ...(many ? ([{ label: t('mergeSelected', 'Merge into one group'), icon: 'merge', onSelect: () => void actions.mergeGroups(ids[0], ids.slice(1)) }] as MenuItem[]) : []),
      ...(!many
        ? ([
            { label: t('addWindow', 'Add this window’s tabs'), icon: 'plus', onSelect: () => void actions.addWindow(group.id) },
            { label: t('replaceWindow', 'Replace with this window’s tabs'), icon: 'window', onSelect: () => void actions.replaceWithWindow(group.id) },
          ] as MenuItem[])
        : []),
      {
        label: t('copy', 'Copy'),
        icon: 'copy',
        submenu: [
          { label: t('copyTitleUrl', 'Titles and links'), onSelect: () => void actions.copyTabs(allTabs(), 'title-url') },
          { label: t('copyUrls', 'Links only'), onSelect: () => void actions.copyTabs(allTabs(), 'url') },
          { label: t('copyMarkdown', 'Markdown'), onSelect: () => void actions.copyTabs(allTabs(), 'markdown') },
          { label: t('copyPipe', 'OneTab format (URL | Title)'), onSelect: () => void actions.copyTabs(allTabs(), 'pipe') },
        ],
      },
      'separator',
      {
        label: many ? t('deleteGroups', 'Delete $1 groups', [ids.length]) : t('delete', 'Delete'),
        icon: 'trash',
        danger: true,
        disabled: !many && !!group.locked,
        shortcut: 'Del',
        onSelect: () => void actions.deleteGroups(ids),
      },
    ];
  };
  const allTabs = () => ids.flatMap((id) => lib.state.groups[id]?.tabs ?? []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const k = e.key;
    if (k === 'Enter') { e.preventDefault(); void actions.restoreGroups(ids); }
    else if (k === 'F2') { e.preventDefault(); lib.setEditing({ kind: 'group', id: group.id }); }
    else if (k === 'n') { e.preventDefault(); lib.setEditing({ kind: 'note', id: group.id }); }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); void actions.deleteGroups(ids); }
    else if (k === 'x' || k === ' ') { e.preventDefault(); select(e.shiftKey); }
    else if (k === 's') { e.preventDefault(); void actions.toggleStar(ids); }
    else if (k === 'l') { e.preventDefault(); void actions.toggleLock(ids); }
    else if (k === 'm') { e.preventDefault(); picker.pickGroupsDestination(ids); }
    else if (k === 'ArrowLeft' && !collapsed) { e.preventDefault(); void actions.toggleCollapsed(group.id); }
    else if (k === 'ArrowRight' && collapsed) { e.preventDefault(); void actions.toggleCollapsed(group.id); }
    else if (k === 'ContextMenu' || (e.shiftKey && k === 'F10')) { e.preventDefault(); menu.open(items(), e.currentTarget as HTMLElement, title); }
  };

  const tagChips = group.tagIds.map((id) => lib.state.tags[id]).filter(Boolean);
  const count = narrowed ? t('countOf', '$1 of $2', [tabs.length, group.tabs.length]) : plural(group.tabs.length, 'tabOne', '$1 tab', 'tabMany', '$1 tabs');
  const cls = ['group-card', selected && 'selected', dnd.isDragging && 'dragging', dnd.indicator && 'drop-' + dnd.indicator, group.locked && 'locked'].filter(Boolean).join(' ');

  return (
    <section ref={dnd.setNodeRef} className={cls} tabIndex={0} data-group-id={group.id} aria-label={title} aria-selected={selected} {...dnd.rowProps} onKeyDown={onKeyDown}>
      <header
        className="group-head"
        onContextMenu={(e) => {
          e.preventDefault();
          menu.open(items(), { x: e.clientX, y: e.clientY }, title);
        }}
      >
        {dnd.handleProps && (
          <button {...dnd.handleProps} aria-label={t('dragGroup', 'Drag group $1', [title])} title={t('dragHint', 'Drag to move. Space to pick up with the keyboard.')}>
            <Icon name="grip" />
          </button>
        )}
        <input
          type="checkbox"
          className="row-check"
          checked={selected}
          aria-label={t('selectGroup', 'Select group $1', [title])}
          onChange={() => undefined}
          onClick={(e) => {
            e.stopPropagation();
            select(e.shiftKey);
          }}
        />
        <button type="button" className="icon-btn chevron" aria-expanded={!collapsed} aria-label={collapsed ? t('expand', 'Expand') : t('collapse', 'Collapse')} onClick={() => void actions.toggleCollapsed(group.id)} disabled={searching}>
          <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={14} />
        </button>
        <div className="group-titles">
          {editingTitle ? (
            <InlineEdit value={group.title} editing className="group-title-input" ariaLabel={t('groupTitle', 'Group title')} placeholder={t('untitled', 'Untitled')} onCommit={(v) => (lib.setEditing(null), void actions.renameGroup(group.id, v))} onCancel={() => lib.setEditing(null)} />
          ) : (
            <h3 className={'group-title' + (group.title ? '' : ' muted')} onDoubleClick={() => lib.setEditing({ kind: 'group', id: group.id })} title={t('renameHint', 'Double-click to rename')}>
              <Highlight text={title} query={lib.query} />
            </h3>
          )}
          <div className="group-meta">
            <span>{count}</span>
            <span aria-hidden>·</span>
            <time dateTime={new Date(group.createdAt).toISOString()}>{formatGroupDate(group.createdAt, Date.now(), undefined, DATE_LABELS())}</time>
            {showFolder && (
              <button type="button" className="link-btn" onClick={() => lib.setFolder(group.folderId ?? 'unfiled')}>
                <Icon name="folder" size={12} /> {actions.folderLabel(group.folderId)}
              </button>
            )}
            {tagChips.map((tag) => (
              <button
                key={tag.id}
                type="button"
                className="tag-chip"
                style={{ '--tag': tag.color } as React.CSSProperties}
                aria-pressed={lib.tagFilter.includes(tag.id)}
                title={t('filterByTag', 'Show only $1', [tag.name])}
                onClick={() => lib.setTagFilter(lib.tagFilter.includes(tag.id) ? lib.tagFilter.filter((x) => x !== tag.id) : [...lib.tagFilter, tag.id])}
              >
                {tag.name}
              </button>
            ))}
          </div>
        </div>
        <span className="group-actions">
          <button type="button" className="btn primary small" onClick={(e) => void actions.restoreGroups(ids, { keep: e.shiftKey || e.ctrlKey || e.metaKey })} title={t('restoreHint', 'Open all tabs. Shift-click to keep the group.')}>
            <Icon name="restore" size={14} /> <span className="label">{t('restore', 'Restore')}</span>
          </button>
          <button type="button" className={'icon-btn' + (group.starred ? ' on' : '')} aria-pressed={!!group.starred} aria-label={group.starred ? t('unstar', 'Unstar') : t('star', 'Star')} onClick={() => void actions.toggleStar([group.id])}>
            <Icon name="star" filled={group.starred} />
          </button>
          <button type="button" className={'icon-btn' + (group.locked ? ' on' : '')} aria-pressed={!!group.locked} aria-label={group.locked ? t('unlock', 'Unlock') : t('lock', 'Lock')} onClick={() => void actions.toggleLock([group.id])}>
            <Icon name={group.locked ? 'lock' : 'unlock'} />
          </button>
          <button type="button" className="icon-btn" aria-label={t('moreFor', 'More for $1', [title])} onClick={(e) => menu.open(items(), e.currentTarget, title)}>
            <Icon name="more" />
          </button>
          <button type="button" className="icon-btn danger" aria-label={t('deleteNamed', 'Delete $1', [title])} disabled={!!group.locked} title={group.locked ? t('lockedNoDelete', 'Locked groups can’t be deleted. Unlock them first.') : undefined} onClick={() => void actions.deleteGroups([group.id])}>
            <Icon name="trash" />
          </button>
        </span>
      </header>
      {(group.note || editingNote) && (
        <div className="group-note">
          {editingNote ? (
            <InlineEdit value={group.note ?? ''} editing multiline ariaLabel={t('note', 'Note')} placeholder={t('notePh', 'Add a note')} onCommit={(v) => (lib.setEditing(null), void actions.setNote(group.id, v))} onCancel={() => lib.setEditing(null)} />
          ) : (
            <p onDoubleClick={() => lib.setEditing({ kind: 'note', id: group.id })}>
              <Highlight text={group.note ?? ''} query={lib.query} />
            </p>
          )}
        </div>
      )}
      {!collapsed && <TabList group={group} tabs={tabs} />}
    </section>
  );
});

function TabList({ group, tabs }: { group: Group; tabs: SavedTab[] }) {
  const endZone = useDropZone({ type: 'group', id: group.id });
  if (!tabs.length)
    return (
      <div ref={endZone.setNodeRef} className={'empty-group' + (endZone.indicator ? ' drop-inside' : '')}>
        {t('emptyGroup', 'No tabs yet. Drag tabs here.')}
      </div>
    );
  return (
    <ul className="tab-list" aria-label={t('tabsIn', 'Tabs in $1', [group.title || t('untitled', 'Untitled')])}>
      {tabs.map((tab, i) => (
        <TabRow key={tab.id} tab={tab} group={group} index={i} />
      ))}
    </ul>
  );
}

export type { Id };
