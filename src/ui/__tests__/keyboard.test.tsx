/**
 * AC 25.1: the core flows (save, find, move to folder, rename folder, restore, undo) can be done with the keyboard
 * alone. Every step below is a key press or typed text on the real dashboard; nothing is clicked.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Store, stateToKeys } from '../../core/store';
import { Dashboard } from '../dashboard/Dashboard';
import { resetSettingsCache } from '../hooks';
import { sampleState } from './fixture';

async function mount() {
  await chrome.storage.local.set(stateToKeys(sampleState()));
  resetSettingsCache();
  const store = new Store();
  await store.load();
  const user = userEvent.setup();
  render(<Dashboard store={store} />);
  await screen.findByRole('navigation', { name: /folders/i });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return { store, user };
}

const card = (title: string) => document.querySelector<HTMLElement>(`.group-card[aria-label="${title}"]`);
const focused = () => document.activeElement as HTMLElement;

/** Presses Tab until `match` holds for the focused element; fails if it is never reached. */
async function tabTo(user: ReturnType<typeof userEvent.setup>, match: (el: HTMLElement) => boolean) {
  for (let i = 0; i < 80; i++) {
    await user.tab();
    if (match(focused())) return focused();
  }
  throw new Error('not reachable with Tab');
}

/** Moves focus with J (next group card) until the named card has it. */
async function jTo(user: ReturnType<typeof userEvent.setup>, title: string) {
  document.body.focus();
  for (let i = 0; i < 10; i++) {
    await user.keyboard('j');
    if (focused() === card(title)) return;
  }
  throw new Error(`J never reached ${title}`);
}

describe('keyboard-only core flows', () => {
  beforeEach(() => {
    location.hash = '';
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('saves the open tabs from the command palette', async () => {
    const { user } = await mount();
    const send = vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({ ok: true, groupIds: [] } as never);
    await user.keyboard('{Control>}k{/Control}');
    expect(await screen.findByPlaceholderText('Type a command, folder or tab')).toHaveFocus();
    await user.keyboard('save all tabs');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'save', mode: 'all' })));
  });

  it('finds a group by typing after pressing /', async () => {
    const { user } = await mount();
    await user.keyboard('/');
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveFocus();
    await user.keyboard('delta');
    await waitFor(() => expect(document.querySelectorAll('.group-card')).toHaveLength(1));
    expect(card('Delta')).not.toBeNull();
  });

  it('focuses search on the same key press, so typing straight after / is not lost', async () => {
    await mount();
    document.body.focus();
    // A raw event with no awaited timers in between, as a fast typist or Playwright sends it.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
    expect(screen.getByRole('searchbox', { name: 'Search' })).toHaveFocus();
  });

  it('moves a group to a folder with M, then undoes it with Ctrl+Z', async () => {
    const { user, store } = await mount();
    await jTo(user, 'Epsilon');
    await user.keyboard('m');
    const picker = await screen.findByRole('searchbox', { name: /move/i });
    expect(picker).toHaveFocus();
    await user.keyboard('Home');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().groups.g5.folderId).toBe('home'));
    document.body.focus();
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(store.getState().groups.g5.folderId).toBeNull());
  });

  it('renames a folder reached with Tab, using F2', async () => {
    const { user, store } = await mount();
    const nav = screen.getByRole('navigation', { name: /folders/i });
    const row = await tabTo(user, (el) => el.getAttribute('role') === 'treeitem' && within(el).queryByText('Home') !== null && nav.contains(el));
    expect(row).toHaveFocus();
    await user.keyboard('{F2}');
    const input = await within(nav).findByRole('textbox', { name: 'Folder name' });
    await waitFor(() => expect(input).toHaveFocus()); // the editor takes focus on the next frame
    await user.keyboard('{Control>}a{/Control}Household{Enter}');
    await waitFor(() => expect(store.getState().folders.home.name).toBe('Household'));
    // Focus goes back to the row rather than dropping to the page.
    await waitFor(() => expect(row).toHaveFocus());
  });

  it('returns focus to the row when a rename is cancelled with Esc', async () => {
    const { user } = await mount();
    const nav = screen.getByRole('navigation', { name: /folders/i });
    const row = await tabTo(user, (el) => el.getAttribute('role') === 'treeitem' && within(el).queryByText('Home') !== null && nav.contains(el));
    await user.keyboard('{F2}');
    const input = await within(nav).findByRole('textbox', { name: 'Folder name' });
    await waitFor(() => expect(input).toHaveFocus());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(row).toHaveFocus());
  });

  it('restores a group with Enter', async () => {
    const { user, store } = await mount();
    const before = (await chrome.tabs.query({})).length;
    await jTo(user, 'Delta');
    await user.keyboard('{Enter}');
    await waitFor(async () => expect((await chrome.tabs.query({})).length).toBe(before + 1));
    expect((await chrome.tabs.query({})).some((t) => t.url === 'https://d1.example.com/')).toBe(true);
    // Restoring removes the group by default; that too can be undone from the keyboard.
    await waitFor(() => expect(store.getState().groups.g4).toBeUndefined());
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(store.getState().groups.g4).toBeDefined());
  });
});
