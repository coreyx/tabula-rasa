/** Opening saved tabs from their rows: chrome:// pages open, and tabs that can't be opened are kept with a message. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChromeFake } from '../../../test/chrome-fake';
import { emptyState, findTab } from '../../core/model';
import { createGroup } from '../../core/ops';
import { Store, stateToKeys } from '../../core/store';
import { LibraryShell } from '../dashboard/Shell';
import { resetSettingsCache } from '../hooks';
import { GroupList } from '../library/GroupList';
import { tab } from './fixture';

const fake = () => chrome as unknown as ChromeFake;
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

async function mount() {
  const s = createGroup(emptyState(), {
    id: 'g',
    title: 'Pages',
    tabs: [tab('ext', 'chrome://extensions/'), tab('kill', 'chrome://kill/'), tab('file', 'file:///home/notes.html'), tab('web')],
  });
  await chrome.storage.local.set(stateToKeys(s));
  fake()._openWindow([{ url: chrome.runtime.getURL('dashboard.html') }]);
  const store = new Store();
  await store.load();
  resetSettingsCache();
  render(<LibraryShell store={store} surface="dashboard">{(visible) => <GroupList visible={visible} />}</LibraryShell>);
  await flush();
  return store;
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)!;
const clickTitle = async (id: string) => {
  fireEvent.click(row(id).querySelector<HTMLElement>('a.tab-title')!);
  await flush();
};
const toasts = () => document.querySelector('.toasts')!;

describe('opening saved tabs', () => {
  beforeEach(() => chrome.storage.local.clear());

  it('opens a saved chrome://extensions/ page and removes it from the list', async () => {
    const store = await mount();
    await clickTitle('ext');
    expect(fake()._tabs.some((t) => t.url === 'chrome://extensions/')).toBe(true);
    expect(findTab(store.getState(), 'ext')).toBeUndefined();
    expect(within(toasts() as HTMLElement).getByText('Opened and removed from the list')).toBeInTheDocument();
  });

  it('keeps a page Chrome refuses and says so', async () => {
    const store = await mount();
    await clickTitle('kill');
    expect(fake()._tabs.some((t) => t.url === 'chrome://kill/')).toBe(false);
    expect(findTab(store.getState(), 'kill')).toBeDefined();
    expect(screen.getByText('Chrome doesn’t let extensions open that page, so it was kept.')).toBeInTheDocument();
  });

  it('keeps a file link without file access and offers the setting', async () => {
    const store = await mount();
    await clickTitle('file');
    expect(findTab(store.getState(), 'file')).toBeDefined();
    expect(
      screen.getByText('Turn on “Allow access to file URLs” for Tabula Rasa to open file links. The tab was kept.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    await flush();
    expect(fake()._tabs.some((t) => t.url === 'chrome://extensions/?id=fakeextensionid')).toBe(true);
    fake()._fileAccess = true;
    await clickTitle('file');
    expect(fake()._tabs.some((t) => t.url === 'file:///home/notes.html')).toBe(true);
    expect(findTab(store.getState(), 'file')).toBeUndefined();
  });

  it('reports kept tabs when opening selected tabs from the row menu', async () => {
    const store = await mount();
    fireEvent.click(within(row('kill')).getByRole('button', { name: /^More for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Open$/ }));
    await flush();
    expect(findTab(store.getState(), 'kill')).toBeDefined();
    expect(screen.getByText('1 tabs couldn’t be opened and were kept.')).toBeInTheDocument();
  });

  it('explains file access when only file links were kept', async () => {
    const store = await mount();
    fireEvent.click(within(row('file')).getByRole('button', { name: /^More for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Open$/ }));
    await flush();
    expect(findTab(store.getState(), 'file')).toBeDefined();
    expect(
      screen.getByText('Turn on “Allow access to file URLs” for Tabula Rasa to open file links. 1 tabs were kept.'),
    ).toBeInTheDocument();
  });
});
