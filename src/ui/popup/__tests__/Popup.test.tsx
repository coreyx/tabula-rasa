import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sample } from '../../../core/__tests__/fixtures';
import { emptyState, type LibraryState } from '../../../core/model';
import { Store } from '../../../core/store';
import type { ChromeFake } from '../../../../test/chrome-fake';
import { makeStore } from '../../views/__tests__/render';
import { Popup } from '../Popup';

const fake = () => chrome as unknown as ChromeFake;
let closeSpy: ReturnType<typeof vi.spyOn>;
let sent: unknown[];

function starredSample(): LibraryState {
  const s = sample();
  s.groups.g3 = { ...s.groups.g3, starred: true };
  s.groups.g1 = { ...s.groups.g1, tabs: s.groups.g1.tabs.map((t, i) => (i === 1 ? { ...t, starred: true } : t)) };
  return s;
}

beforeEach(() => {
  closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined);
  sent = [];
  fake()._openWindow([
    { url: 'https://open.example/', title: 'Open', active: true },
    { url: 'https://other.example/', title: 'Other' },
  ]);
  chrome.runtime.sendMessage = (async (msg: unknown) => {
    // The incognito banner asks what is waiting when the popup opens; these tests are about the save buttons.
    if ((msg as { type?: string }).type === 'incognitoPending') return { ok: true, pending: [] };
    sent.push(msg);
    return { ok: true, groupIds: ['new'] };
  }) as typeof chrome.runtime.sendMessage;
});
afterEach(() => closeSpy.mockRestore());

async function setup(state: LibraryState = starredSample(), settings = {}) {
  const store = await makeStore(state, settings);
  const user = userEvent.setup();
  const utils = render(<Popup store={store} />);
  await screen.findByRole('searchbox');
  return { user, store, ...utils };
}

describe('Popup saving', () => {
  it('sends save messages with the active tab id', async () => {
    const { user } = await setup();
    const activeId = fake()._tabs.find((t) => t.active)!.id;
    await user.click(screen.getByRole('button', { name: /Save all tabs/ }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(sent).toEqual([{ type: 'save', mode: 'all', tabId: activeId }]);
    await user.click(screen.getByRole('button', { name: 'This tab' }));
    await user.click(screen.getByRole('button', { name: 'This window' }));
    await user.click(screen.getByRole('button', { name: 'All windows' }));
    await user.click(screen.getByText('More ways to save'));
    await user.click(screen.getByRole('button', { name: 'Tabs to the right' }));
    await waitFor(() => expect(sent).toHaveLength(5));
    expect(sent.map((m) => (m as { mode: string }).mode)).toEqual(['all', 'tab', 'window', 'all-windows', 'right']);
  });

  it('reports a failed save and an empty one', async () => {
    const { user } = await setup();
    chrome.runtime.sendMessage = (async () => ({ ok: false, error: 'No permission' })) as typeof chrome.runtime.sendMessage;
    await user.click(screen.getByRole('button', { name: /Save all tabs/ }));
    expect(await screen.findByText('Couldn’t save: No permission')).toBeInTheDocument();
    chrome.runtime.sendMessage = (async () => ({ ok: true, groupIds: [] })) as typeof chrome.runtime.sendMessage;
    await user.click(screen.getByRole('button', { name: 'This tab' }));
    expect(await screen.findByText('There were no tabs to save.')).toBeInTheDocument();
  });
});

describe('Popup navigation', () => {
  it('opens the dashboard through the service worker and closes', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Open dashboard' }));
    await waitFor(() => expect(closeSpy).toHaveBeenCalled());
    expect(sent).toEqual([{ type: 'openDashboard' }]);
  });

  it('falls back to opening the dashboard tab itself', async () => {
    chrome.runtime.sendMessage = (async () => {
      throw new Error('no receiver');
    }) as typeof chrome.runtime.sendMessage;
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Open dashboard' }));
    await waitFor(() => expect(fake()._tabs.some((t) => (t.url ?? '').endsWith('dashboard.html'))).toBe(true));
    expect(closeSpy).toHaveBeenCalled();
  });

  it('opens the side panel for the current window', async () => {
    const open = vi.fn(async () => undefined);
    chrome.sidePanel.open = open as unknown as typeof chrome.sidePanel.open;
    const { user } = await setup();
    const winId = fake()._windows[0].id;
    // Let the window id load before the click, as it would in the browser.
    await waitFor(async () => {
      await user.click(screen.getByRole('button', { name: 'Open side panel' }));
      expect(open).toHaveBeenCalledWith({ windowId: winId });
    });
    await waitFor(() => expect(closeSpy).toHaveBeenCalled());
  });
});

describe('Popup library', () => {
  it('shows starred groups and tabs, and restores a starred group', async () => {
    const { user, store } = await setup();
    const list = screen.getByRole('list', { name: 'Starred' });
    expect(within(list).getByText('Three')).toBeInTheDocument();
    expect(within(list).getByText('b')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: /Three/ }));
    await waitFor(() => expect(fake()._tabs.some((t) => t.url === 'https://d.com/')).toBe(true));
    expect(await screen.findByText(/Opened 1 tab\./)).toBeInTheDocument();
    // Default settings remove a restored group.
    await waitFor(() => expect(store.getState().groups.g3).toBeUndefined());
  });

  it('searches saved tabs and opens a result with Enter', async () => {
    const { user, store } = await setup();
    const box = screen.getByRole('searchbox', { name: 'Search saved tabs' });
    expect(box).toHaveFocus();
    await user.type(box, 'c.com');
    const results = screen.getByRole('list', { name: 'Search results' });
    expect(within(results).getAllByRole('button')).toHaveLength(1);
    expect(within(results).getByText('Two')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(fake()._tabs.some((t) => t.url === 'https://c.com/')).toBe(true));
    // The saved copy is removed (and with it the now-empty group).
    await waitFor(() => expect(Object.values(store.getState().groups).flatMap((g) => g.tabs.map((t) => t.url))).not.toContain('https://c.com/'));
  });

  it('keeps the saved tab when “remove after opening” is off, and moves through results with arrows', async () => {
    const { user, store } = await setup(starredSample(), { removeAfterRestore: false });
    const box = screen.getByRole('searchbox', { name: 'Search saved tabs' });
    await user.type(box, '.com');
    const buttons = within(screen.getByRole('list', { name: 'Search results' })).getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(1);
    await user.keyboard('{ArrowDown}');
    expect(buttons[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(buttons[1]).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(box).toHaveFocus();
    await user.click(buttons[0]);
    await screen.findByText(/Opened\./);
    expect(Object.values(store.getState().groups).reduce((n, g) => n + g.tabs.length, 0)).toBe(5);
  });

  it('says when nothing matches', async () => {
    const { user } = await setup();
    await user.type(screen.getByRole('searchbox'), 'zzzz');
    expect(screen.getByText('No saved tabs match.')).toBeInTheDocument();
  });

  it('says when nothing is saved', async () => {
    await setup(emptyState());
    expect(screen.getByText(/Nothing saved yet/)).toBeInTheDocument();
  });

  it('loads the store itself when given an unloaded one', async () => {
    await makeStore(sample());
    const store = new Store();
    render(<Popup store={store} />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByText(/Star groups or tabs/)).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveAttribute('placeholder', 'Search 5 saved tabs…');
  });
});
