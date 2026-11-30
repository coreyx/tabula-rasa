/**
 * Regression test for the reference extension's worst bug: drag handles vanish after switching away from the first
 * folder. Every group and tab row must keep an enabled handle in every view, under search and under sorting.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store, stateToKeys } from '../../core/store';
import { LibraryShell } from '../dashboard/Shell';
import { resetSettingsCache } from '../hooks';
import { GroupList } from '../library/GroupList';
import { Sidebar } from '../library/Sidebar';
import { useLib } from '../library/context';
import { sampleState } from './fixture';

/** Exposes the library context so tests can search and sort the way the toolbar does. */
let lib: ReturnType<typeof useLib> | null = null;
function Grab() {
  lib = useLib();
  return null;
}

async function mount() {
  await chrome.storage.local.set(stateToKeys(sampleState()));
  const store = new Store();
  await store.load();
  resetSettingsCache();
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  const utils = render(
    <LibraryShell store={store} surface="dashboard">
      {(visible) => (
        <>
          <Grab />
          <Sidebar />
          <GroupList visible={visible} />
        </>
      )}
    </LibraryShell>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { store, ...utils };
}

function expectHandles(container: HTMLElement) {
  const cards = container.querySelectorAll<HTMLElement>('.group-card');
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) {
    const handle = card.querySelector<HTMLButtonElement>('.group-head .drag-handle');
    expect(handle, `group ${card.dataset.groupId} has a handle`).not.toBeNull();
    expect(handle!.disabled).toBe(false);
  }
  const rows = container.querySelectorAll<HTMLElement>('.tab-row');
  for (const row of rows) {
    const handle = row.querySelector<HTMLButtonElement>('.drag-handle');
    expect(handle, `tab ${row.dataset.tabId} has a handle`).not.toBeNull();
    expect(handle!.disabled).toBe(false);
  }
  return { groups: cards.length, tabs: rows.length };
}

const openFolder = async (name: RegExp | string) => {
  const nav = screen.getByRole('navigation', { name: /folders/i });
  await act(async () => {
    fireEvent.click(within(nav).getByText(name));
    await new Promise((r) => setTimeout(r, 0));
  });
};

describe('drag handles stay available', () => {
  beforeEach(() => {
    resetSettingsCache();
  });

  it('on every group and tab after switching between folders', async () => {
    const { container } = await mount();
    expect(expectHandles(container).groups).toBe(5);
    await openFolder('Work');
    expect(expectHandles(container)).toEqual({ groups: 2, tabs: 3 });
    await openFolder('Home');
    expect(expectHandles(container)).toEqual({ groups: 1, tabs: 1 });
    await openFolder('Sub');
    expect(expectHandles(container).groups).toBe(1);
    await openFolder('Unfiled');
    expect(expectHandles(container).groups).toBe(1);
    await openFolder('Work');
    expect(expectHandles(container).groups).toBe(2);
  });

  it('under a search, in every folder', async () => {
    const { container } = await mount();
    await act(async () => {
      lib!.setQuery('a');
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(expectHandles(container).groups).toBeGreaterThan(0);
    await openFolder('Home');
    await act(async () => {
      lib!.setQuery('delta');
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(expectHandles(container).groups).toBe(1);
  });

  it('under every sort order, after switching folders', async () => {
    const { container } = await mount();
    for (const groupSort of ['newest', 'oldest', 'title', 'count', 'manual'] as const) {
      await act(async () => {
        lib!.setSettings({ groupSort });
        await new Promise((r) => setTimeout(r, 0));
      });
      await openFolder('Work');
      expect(expectHandles(container)).toEqual({ groups: 2, tabs: 3 });
      await openFolder('Home');
      expect(expectHandles(container).groups).toBe(1);
    }
  });

  it('keeps every handle keyboard-operable (focusable and announced as draggable)', async () => {
    const { container } = await mount();
    await openFolder('Work');
    for (const h of container.querySelectorAll<HTMLButtonElement>('.drag-handle')) {
      expect(h.getAttribute('aria-roledescription')).toBe('draggable');
      expect(h.tabIndex).toBe(0);
    }
  });

  it('on folder rows in the sidebar, whichever folder is open', async () => {
    const { container } = await mount();
    for (const name of ['Work', 'Home', 'Work']) {
      await openFolder(name);
      const rows = container.querySelectorAll('.sidebar .tree-row:not(.special)');
      expect(rows.length).toBeGreaterThanOrEqual(2);
      for (const row of rows) expect(row.querySelector('.drag-handle:not([disabled])')).not.toBeNull();
    }
  });
});
