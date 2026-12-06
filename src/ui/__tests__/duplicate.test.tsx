/** Duplicating saved tabs from the row menu, the D key and the selection bar, and the "New group" button. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store, stateToKeys } from '../../core/store';
import { ActionBar } from '../dashboard/ActionBar';
import { LibraryShell } from '../dashboard/Shell';
import { resetSettingsCache } from '../hooks';
import { useLib } from '../library/context';
import { GroupList } from '../library/GroupList';
import { sampleState } from './fixture';

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

let lib: ReturnType<typeof useLib> | null = null;
function Probe() {
  lib = useLib();
  return null;
}

async function mount(folder = 'all') {
  localStorage.setItem('tr:folder', folder);
  await chrome.storage.local.set(stateToKeys(sampleState()));
  const store = new Store();
  await store.load();
  resetSettingsCache();
  render(
    <LibraryShell store={store} surface="dashboard">
      {(visible) => (
        <>
          <Probe />
          <ActionBar />
          <GroupList visible={visible} />
        </>
      )}
    </LibraryShell>,
  );
  await flush();
  return store;
}

const urls = (store: Store, gid: string) => store.getState().groups[gid].tabs.map((t) => t.url);
const row = (id: string) => document.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;

beforeEach(() => chrome.storage.local.clear());
afterEach(() => localStorage.clear());

describe('duplicating saved tabs', () => {
  it('copies one tab from its right-click menu, right after the original, and Undo removes it', async () => {
    const store = await mount();
    fireEvent.contextMenu(row('a1'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Duplicate(?! d)/ }));
    await flush();
    const tabs = store.getState().groups.g1.tabs;
    expect(tabs.map((t) => t.title)).toEqual(['A1', 'A1', 'A2']);
    expect(tabs[1].id).not.toBe('a1');
    fireEvent.click(await screen.findByRole('button', { name: /Undo/ }));
    await flush();
    expect(store.getState().groups.g1.tabs).toHaveLength(2);
  });

  it('copies a focused tab with the D key', async () => {
    const store = await mount();
    fireEvent.keyDown(row('b1'), { key: 'd' });
    await flush();
    expect(store.getState().groups.g2.tabs).toHaveLength(2);
  });

  it('copies a selection from the selection bar, each copy after its own original, and clears the selection', async () => {
    const user = userEvent.setup();
    const store = await mount();
    await user.click(within(row('a1')).getByRole('checkbox'));
    await user.click(within(row('e2')).getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /^Duplicate(?! d)/ }));
    await flush();
    expect(urls(store, 'g1')).toHaveLength(3);
    expect(store.getState().groups.g1.tabs[1].url).toBe(store.getState().groups.g1.tabs[0].url);
    const e = store.getState().groups.g5.tabs;
    expect(e.map((t) => t.title)).toEqual(['E1', 'E2', 'E2']);
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('labels the menu item for several selected tabs and copies them all', async () => {
    const user = userEvent.setup();
    const store = await mount();
    await user.click(within(row('a1')).getByRole('checkbox'));
    await user.click(within(row('a2')).getByRole('checkbox'));
    fireEvent.contextMenu(row('a1'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Duplicate 2 tabs/ }));
    await flush();
    expect(store.getState().groups.g1.tabs.map((t) => t.title)).toEqual(['A1', 'A1', 'A2', 'A2']);
  });

  it('has no Duplicate button for a group selection', async () => {
    const user = userEvent.setup();
    await mount();
    await user.click(screen.getAllByRole('checkbox', { name: /^Select group Alpha/ })[0]);
    expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
  });
});

describe('New group button', () => {
  const button = () => screen.queryByRole('button', { name: 'New group' });

  it('creates an empty group in the open folder and opens its title for editing', async () => {
    const user = userEvent.setup();
    const store = await mount('home');
    const before = new Set(Object.keys(store.getState().groups));
    await user.click(button()!);
    await flush();
    const added = Object.values(store.getState().groups).filter((g) => !before.has(g.id));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ folderId: 'home', tabs: [] });
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
  });

  it.each(['all', 'unfiled'])('creates the group in Unfiled from %s', async (view) => {
    const user = userEvent.setup();
    const store = await mount(view);
    const before = new Set(Object.keys(store.getState().groups));
    await user.click(button()!);
    await flush();
    const added = Object.values(store.getState().groups).filter((g) => !before.has(g.id));
    expect(added).toHaveLength(1);
    expect(added[0].folderId).toBeNull();
  });

  it('is not offered in Starred', async () => {
    await mount('starred');
    expect(button()).toBeNull();
  });

  it('is hidden while searching', async () => {
    await mount();
    expect(button()).not.toBeNull();
    await act(async () => {
      lib!.setQuery('alpha');
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(button()).toBeNull();
  });
});
