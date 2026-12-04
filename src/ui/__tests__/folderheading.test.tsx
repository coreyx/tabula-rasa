/** Renaming the open folder from the heading above its groups, in the dashboard and the side panel. */
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store, stateToKeys } from '../../core/store';
import { LibraryShell } from '../dashboard/Shell';
import { resetSettingsCache } from '../hooks';
import { GroupList } from '../library/GroupList';
import type { LibraryCtx } from '../library/context';
import { sampleState } from './fixture';

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

/** Mounts the group list with `folder` open, the way the dashboard and side panel remember it between visits. */
async function mount(folder: string, surface: LibraryCtx['surface'] = 'dashboard') {
  localStorage.setItem('tr:folder', folder);
  await chrome.storage.local.set(stateToKeys(sampleState()));
  const store = new Store();
  await store.load();
  resetSettingsCache();
  render(<LibraryShell store={store} surface={surface}>{(visible) => <GroupList visible={visible} />}</LibraryShell>);
  await flush();
  return store;
}

const heading = () => screen.getByRole('heading', { level: 2 });

describe.each(['dashboard', 'sidepanel'] as const)('renaming the open folder from its heading (%s)', (surface) => {
  beforeEach(() => chrome.storage.local.clear());
  afterEach(() => localStorage.clear());

  it('renames by double-click on the name, and saves on Enter', async () => {
    const user = userEvent.setup();
    const store = await mount('sub', surface);
    await user.dblClick(within(heading()).getByText('Sub'));
    const input = await screen.findByRole('textbox', { name: 'Folder name' });
    expect(input).toHaveValue('Sub');
    await user.clear(input);
    await user.type(input, 'Research{Enter}');
    await flush();
    expect(store.getState().folders.sub.name).toBe('Research');
    expect(within(heading()).getByText('Research')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).toBeNull();
  });

  it('opens the same editor from the pencil button', async () => {
    const user = userEvent.setup();
    const store = await mount('home', surface);
    await user.click(screen.getByRole('button', { name: 'Rename Home' }));
    const input = await screen.findByRole('textbox', { name: 'Folder name' });
    await user.clear(input);
    await user.type(input, 'House{Enter}');
    await flush();
    expect(store.getState().folders.home.name).toBe('House');
  });

  it('keeps the old name on Esc', async () => {
    const user = userEvent.setup();
    const store = await mount('home', surface);
    await user.click(screen.getByRole('button', { name: 'Rename Home' }));
    const input = await screen.findByRole('textbox', { name: 'Folder name' });
    await user.clear(input);
    await user.type(input, 'Elsewhere{Escape}');
    await flush();
    expect(store.getState().folders.home.name).toBe('Home');
    expect(within(heading()).getByText('Home')).toBeInTheDocument();
  });

  it('keeps the old name when the new one is blank', async () => {
    const user = userEvent.setup();
    const store = await mount('home', surface);
    await user.click(screen.getByRole('button', { name: 'Rename Home' }));
    const input = await screen.findByRole('textbox', { name: 'Folder name' });
    await user.clear(input);
    await user.type(input, '   {Enter}');
    await flush();
    expect(store.getState().folders.home.name).toBe('Home');
  });

  it('offers no rename in views that are not folders', async () => {
    await mount('all', surface);
    expect(heading()).toHaveTextContent('All groups');
    expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
  });

  it('leaves parent folders in the path as links that open them', async () => {
    await mount('sub', surface);
    const path = screen.getByRole('navigation', { name: 'Folder path' });
    expect(within(path).getByRole('button', { name: 'Work' })).toBeInTheDocument();
    expect(within(path).queryByRole('button', { name: 'Rename Work' })).toBeNull();
  });
});
