/** Dashboard-wide state shared by the sidebar, the group list and the action bar. */
import { createContext, useContext } from 'react';
import type { Id, LibraryState } from '../../core/model';
import type { Settings } from '../../core/settings';
import type { Store } from '../../core/store';

export type FolderView = 'all' | 'unfiled' | 'starred' | Id;
export const isSpecialView = (f: FolderView): f is 'all' | 'unfiled' | 'starred' => f === 'all' || f === 'unfiled' || f === 'starred';

/**
 * What is being renamed or edited in place, if anything. A folder can be renamed in its folder tree row (`folder`) or
 * in the heading above its groups (`folderHeading`); the two are separate so only one editor opens at a time.
 */
export type EditTarget =
  | { kind: 'folder'; id: Id }
  | { kind: 'folderHeading'; id: Id }
  | { kind: 'group'; id: Id }
  | { kind: 'note'; id: Id }
  | { kind: 'tab'; id: Id }
  | { kind: 'tabUrl'; id: Id }
  | { kind: 'tag'; id: Id };

export interface Selection {
  groups: Set<Id>;
  tabs: Set<Id>;
}

export interface LibraryCtx {
  store: Store;
  state: LibraryState;
  settings: Settings;
  setSettings: (p: Partial<Settings>) => void;
  folder: FolderView;
  setFolder: (f: FolderView) => void;
  query: string;
  setQuery: (q: string) => void;
  tagFilter: Id[];
  setTagFilter: (ids: Id[]) => void;
  editing: EditTarget | null;
  setEditing: (e: EditTarget | null) => void;
  selection: Selection;
  setSelection: (s: Selection) => void;
  /** Ids of groups/tabs in display order, for shift-click ranges and J/K navigation. */
  visibleOrder: { groups: Id[]; tabs: Id[] };
  /** Surface used to size things: the side panel is narrower and simpler. */
  surface: 'dashboard' | 'sidepanel' | 'popup';
}

export const LibraryContext = createContext<LibraryCtx | null>(null);

export function useLib(): LibraryCtx {
  const c = useContext(LibraryContext);
  if (!c) throw new Error('useLib outside LibraryContext');
  return c;
}

export const emptySelection = (): Selection => ({ groups: new Set(), tabs: new Set() });
