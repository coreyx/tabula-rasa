/** Works out which groups (and which of their tabs) the group list shows, in display order. Pure, so it's tested directly. */
import { descendantFolderIds, type Group, type Id, type LibraryState } from '../../core/model';
import { matchGroup, parseQuery } from '../../core/search';
import { sortGroups, sortTabs } from '../../core/sort';
import type { GroupSort, TabSort } from '../../core/settings';
import type { FolderView } from './context';

export interface VisibleGroup {
  group: Group;
  /** Tabs to show, already sorted. */
  tabs: Group['tabs'];
  /** True when a search or the Starred view narrowed the tabs. */
  narrowed: boolean;
}

export interface VisibleResult {
  groups: VisibleGroup[];
  order: { groups: Id[]; tabs: Id[] };
  tabCount: number;
  /** True when the folder view includes groups from subfolders (only while searching). */
  includesSubfolders: boolean;
}

export interface VisibleInput {
  state: LibraryState;
  folder: FolderView;
  query: string;
  tagFilter: Id[];
  groupSort: GroupSort;
  tabSort: TabSort;
}

export function computeVisible({ state, folder, query, tagFilter, groupSort, tabSort }: VisibleInput): VisibleResult {
  const q = parseQuery(query);
  const searching = !q.isEmpty;
  // A folder shows its own groups; while searching it also covers its subfolders, so a search never hides a match one level down.
  let scope: (g: Group) => boolean;
  if (folder === 'all') scope = () => true;
  else if (folder === 'unfiled') scope = (g) => g.folderId === null;
  else if (folder === 'starred') scope = (g) => !!g.starred || g.tabs.some((x) => x.starred);
  else if (searching) {
    const ids = descendantFolderIds(state, folder);
    scope = (g) => !!g.folderId && ids.has(g.folderId);
  } else scope = (g) => g.folderId === folder;

  const tagSet = new Set(tagFilter);
  const picked: VisibleGroup[] = [];
  for (const g of Object.values(state.groups)) {
    if (!scope(g)) continue;
    if (tagSet.size && !g.tagIds.some((id) => tagSet.has(id))) continue;
    const m = matchGroup(g, q, { state });
    if (!m.matches) continue;
    let tabs = m.tabIds ? g.tabs.filter((x) => m.tabIds!.has(x.id)) : g.tabs;
    let narrowed = !!m.tabIds;
    if (folder === 'starred' && !g.starred) {
      tabs = tabs.filter((x) => x.starred);
      narrowed = true;
    }
    if (narrowed && !tabs.length) continue;
    picked.push({ group: g, tabs, narrowed });
  }

  // Manual order inside one folder is the stored order. Elsewhere "manual" means newest first, like the reference extension's All view.
  const effective: GroupSort = groupSort === 'manual' && (folder === 'all' || folder === 'starred' || searching) ? 'newest' : groupSort;
  const byId = new Map(picked.map((v) => [v.group.id, v]));
  const sorted = sortGroups(
    picked.map((v) => v.group),
    effective,
  ).map((g) => {
    const v = byId.get(g.id)!;
    return { ...v, tabs: sortTabs(v.tabs, tabSort) };
  });

  const order = { groups: sorted.map((v) => v.group.id), tabs: sorted.flatMap((v) => (v.group.collapsed && !searching ? [] : v.tabs.map((x) => x.id))) };
  const tabCount = sorted.reduce((n, v) => n + v.tabs.length, 0);
  return { groups: sorted, order, tabCount, includesSubfolders: searching && !['all', 'unfiled', 'starred'].includes(folder) };
}

/** True when dropping to reorder makes sense in this view: one folder, manual sort, no search. */
export function canReorder(folder: FolderView, groupSort: GroupSort, query: string): boolean {
  return groupSort === 'manual' && folder !== 'all' && folder !== 'starred' && !query.trim();
}
