/** Test helpers: a loaded Store on the chrome fake, rendered inside the providers the dashboard uses. */
import { render } from '@testing-library/react';
import { useState, type ReactElement, type ReactNode } from 'react';
import type { LibraryState } from '../../../core/model';
import { DEFAULT_SETTINGS, type Settings } from '../../../core/settings';
import { setStoreForTests, stateToKeys, Store } from '../../../core/store';
import { MenuProvider } from '../../components/Menu';
import { ToastProvider } from '../../components/Toast';
import { resetSettingsCache, useLibrary, useSettings } from '../../hooks';
import { emptySelection, LibraryContext, type EditTarget, type FolderView, type LibraryCtx, type Selection } from '../../library/context';

export async function makeStore(state?: LibraryState, settings: Partial<Settings> = {}): Promise<Store> {
  const full = { ...DEFAULT_SETTINGS, ...settings };
  await chrome.storage.local.set({ settings: full, ...(state ? stateToKeys(state) : {}) });
  resetSettingsCache(full);
  const store = new Store();
  await store.load();
  setStoreForTests(store);
  return store;
}

function Providers({ store, children }: { store: Store; children: ReactNode }) {
  const state = useLibrary(store);
  const [settings, setSettings] = useSettings();
  const [folder, setFolder] = useState<FolderView>('all');
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [selection, setSelection] = useState<Selection>(emptySelection());
  const ctx: LibraryCtx = {
    store,
    state,
    settings,
    setSettings,
    folder,
    setFolder,
    query,
    setQuery,
    tagFilter,
    setTagFilter,
    editing,
    setEditing,
    selection,
    setSelection,
    visibleOrder: { groups: [], tabs: [] },
    surface: 'dashboard',
  };
  return (
    <ToastProvider>
      <MenuProvider>
        <LibraryContext.Provider value={ctx}>{children}</LibraryContext.Provider>
      </MenuProvider>
    </ToastProvider>
  );
}

export async function renderView(ui: ReactElement, opts: { state?: LibraryState; settings?: Partial<Settings> } = {}) {
  const store = await makeStore(opts.state, opts.settings);
  const utils = render(<Providers store={store}>{ui}</Providers>);
  return { store, ...utils };
}

/** Lets queued storage writes and their onChanged microtasks settle. */
export const flush = () => new Promise((r) => setTimeout(r, 0));
