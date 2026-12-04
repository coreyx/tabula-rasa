/**
 * The group header's lesser actions (star, lock, delete) carry stable class names so narrow cards can
 * hide them, and each one stays reachable from the card's More menu when it is hidden.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store, stateToKeys } from '../../core/store';
import { LibraryShell } from '../dashboard/Shell';
import { resetSettingsCache } from '../hooks';
import { GroupList } from '../library/GroupList';
import { sampleState } from './fixture';

/** Renders the dashboard's group list over the shared sample library. */
async function mount() {
  await chrome.storage.local.set(stateToKeys(sampleState()));
  const store = new Store();
  await store.load();
  resetSettingsCache();
  render(
    <LibraryShell store={store} surface="dashboard">
      {(visible) => <GroupList visible={visible} />}
    </LibraryShell>,
  );
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('group header actions', () => {
  beforeEach(() => chrome.storage.local.clear());

  it('marks the star, lock and delete buttons with their action classes', async () => {
    await mount();
    const cards = document.querySelectorAll<HTMLElement>('.group-card');
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const actions = card.querySelector('.group-actions')!;
      expect(actions.querySelectorAll('.act-star')).toHaveLength(1);
      expect(actions.querySelectorAll('.act-lock')).toHaveLength(1);
      expect(actions.querySelectorAll('.act-delete')).toHaveLength(1);
    }
  });

  it('offers star, lock and delete in the More menu, where narrow cards send them', async () => {
    await mount();
    const card = document.querySelector<HTMLElement>('.group-card')!;
    fireEvent.click(card.querySelector<HTMLElement>('.group-actions [aria-label^="More for"]')!);
    expect(await screen.findByRole('menuitem', { name: /^(Star|Unstar)/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^(Lock|Unlock)/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^Delete/ })).toBeInTheDocument();
  });
});
