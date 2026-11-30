/** Editing a saved tab's title and link from the row: in place, persisted, and protected against bad links. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { findTab } from '../../core/model';
import { Store, stateToKeys } from '../../core/store';
import { LibraryShell } from '../dashboard/Shell';
import { resetSettingsCache } from '../hooks';
import { GroupList } from '../library/GroupList';
import { sampleState } from './fixture';

async function mount() {
  await chrome.storage.local.set(stateToKeys(sampleState()));
  const store = new Store();
  await store.load();
  resetSettingsCache();
  render(<LibraryShell store={store} surface="dashboard">{(visible) => <GroupList visible={visible} />}</LibraryShell>);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return store;
}

const firstTab = (store: Store) => {
  const g = Object.values(store.getState().groups).find((x) => x.tabs.length)!;
  return g.tabs[0];
};

async function openLinkEditor(store: Store) {
  const tab = firstTab(store);
  const row = document.querySelector<HTMLElement>(`[data-tab-id="${tab.id}"]`)!;
  fireEvent.click(within(row).getByRole('button', { name: /^More for/ }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /Edit link/ }));
  return { tab, input: await within(row).findByRole('textbox', { name: 'Link' }) };
}

describe('editing a saved tab', () => {
  beforeEach(() => chrome.storage.local.clear());

  it('changes the link from the row menu and keeps it after a reload', async () => {
    const user = userEvent.setup();
    const store = await mount();
    const { tab, input } = await openLinkEditor(store);
    await user.clear(input);
    await user.type(input, 'example.org/new{Enter}');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(findTab(store.getState(), tab.id)?.tab.url).toBe('https://example.org/new');
    const again = new Store();
    await again.load();
    expect(findTab(again.getState(), tab.id)?.tab.url).toBe('https://example.org/new');
  });

  it('keeps the old link when the new one could run code', async () => {
    const user = userEvent.setup();
    const store = await mount();
    const { tab, input } = await openLinkEditor(store);
    const before = tab.url;
    await user.clear(input);
    await user.type(input, 'javascript:alert(1){Enter}');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(findTab(store.getState(), tab.id)?.tab.url).toBe(before);
    expect(await screen.findByText(/isn’t a link that can be opened/)).toBeInTheDocument();
  });

  it('renames a tab in place with F2', async () => {
    const user = userEvent.setup();
    const store = await mount();
    const tab = firstTab(store);
    const row = document.querySelector<HTMLElement>(`[data-tab-id="${tab.id}"]`)!;
    row.focus();
    fireEvent.keyDown(row, { key: 'F2' });
    const input = await within(row).findByRole('textbox', { name: 'Tab title' });
    await user.clear(input);
    await user.type(input, 'Renamed{Enter}');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(findTab(store.getState(), tab.id)?.tab.title).toBe('Renamed');
  });
});
