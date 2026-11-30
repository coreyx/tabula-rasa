import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addHistory, loadHistory, type ClosedEntry } from '../../../core/history';
import { sample } from '../../../core/__tests__/fixtures';
import type { ChromeFake } from '../../../../test/chrome-fake';
import { ClosedView, filterClosed, groupByDay } from '../ClosedView';
import { renderView } from './render';

const NOW = new Date(2026, 10, 30, 12, 0, 0).getTime();
const H = 60 * 60 * 1000;
const fake = () => chrome as unknown as ChromeFake;

const entries = (): ClosedEntry[] => [
  { id: 'e1', url: 'https://news.example/today', title: 'Morning news', closedAt: NOW - 1 * H },
  { id: 'e2', url: 'https://docs.example/café', title: 'Café recipes', closedAt: NOW - 2 * H },
  { id: 'e3', url: 'https://old.example/y', title: 'Yesterday page', closedAt: NOW - 20 * H },
  { id: 'e4', url: 'https://older.example/z', title: 'Ten days ago', closedAt: NOW - 240 * H },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('filterClosed / groupByDay', () => {
  it('filters by range and accent-insensitive words', () => {
    const list = entries();
    expect(filterClosed(list, 'all', '', NOW)).toHaveLength(4);
    expect(filterClosed(list, 'today', '', NOW).map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(filterClosed(list, 'yesterday', '', NOW).map((e) => e.id)).toEqual(['e3']);
    expect(filterClosed(list, '7', '', NOW).map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(filterClosed(list, '30', '', NOW)).toHaveLength(4);
    expect(filterClosed(list, 'all', 'cafe', NOW).map((e) => e.id)).toEqual(['e2']);
    expect(filterClosed(list, 'all', 'older.example', NOW).map((e) => e.id)).toEqual(['e4']);
  });

  it('groups consecutive entries by local day', () => {
    const days = groupByDay(entries());
    expect(days.map((d) => d.entries.map((e) => e.id))).toEqual([['e1', 'e2'], ['e3'], ['e4']]);
  });
});

describe('ClosedView', () => {
  async function setup() {
    await addHistory(entries());
    const user = userEvent.setup();
    const r = await renderView(<ClosedView />, { state: sample() });
    await screen.findByText('Morning news');
    return { user, ...r };
  }

  it('lists entries grouped under day headings', async () => {
    await setup();
    expect(screen.getByRole('region', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Yesterday' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Today' })).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('4 closed tabs')).toBeInTheDocument();
  });

  it('searches and filters by range', async () => {
    const { user } = await setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search recently closed tabs' }), 'cafe');
    expect(screen.getByText('Café recipes')).toBeInTheDocument();
    expect(screen.queryByText('Morning news')).not.toBeInTheDocument();
    expect(screen.getByText('1 of 4 closed tabs')).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Search recently closed tabs' }));
    await user.click(screen.getByRole('radio', { name: 'Yesterday' }));
    expect(screen.getByRole('radio', { name: 'Yesterday' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Yesterday page')).toBeInTheDocument();
    expect(screen.queryByText('Morning news')).not.toBeInTheDocument();
  });

  it('reopens an entry in a new tab', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Reopen Morning news' }));
    await waitFor(() => expect(fake()._tabs.some((t) => t.url === 'https://news.example/today')).toBe(true));
    expect(await screen.findByText('Reopened 1 tab')).toBeInTheDocument();
  });

  it('deletes an entry and undoes the delete', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: 'Delete Morning news from history' }));
    await waitFor(() => expect(screen.queryByText('Morning news')).not.toBeInTheDocument());
    expect((await loadHistory()).map((e) => e.id)).toEqual(['e2', 'e3', 'e4']);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Morning news')).toBeInTheDocument();
    expect((await loadHistory()).map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4']);
  });

  it('saves selected entries to a new group in a folder (undoable)', async () => {
    const { user, store } = await setup();
    await user.click(screen.getByRole('checkbox', { name: 'Select Morning news' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Café recipes' }));
    const bar = screen.getByRole('toolbar', { name: 'Actions for selected entries' });
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    await user.click(within(bar).getByRole('button', { name: /Save to a new group/ }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByRole('textbox', { name: 'Group name' });
    await user.clear(name);
    await user.type(name, 'From history');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Folder' }), 'B');
    await user.click(within(dialog).getByRole('button', { name: 'Save group' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const g = Object.values(store.getState().groups).find((x) => x.title === 'From history');
    expect(g).toBeDefined();
    expect(g!.folderId).toBe('B');
    expect(g!.tabs.map((x) => x.url)).toEqual(['https://news.example/today', 'https://docs.example/café']);
    expect(store.canUndo()).toBe(true);
    // History is kept: saving does not remove entries.
    expect(await loadHistory()).toHaveLength(4);
  });

  it('selects a whole day with the day checkbox and deletes the selection', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('checkbox', { name: 'Select all from Today' }));
    await user.click(within(screen.getByRole('toolbar')).getByRole('button', { name: /Delete/ }));
    await waitFor(async () => expect((await loadHistory()).map((e) => e.id)).toEqual(['e3', 'e4']));
  });

  it('clears all history only after confirming', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: /Clear all/ }));
    let dialog = await screen.findByRole('dialog', { name: 'Clear all history?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await loadHistory()).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: /Clear all/ }));
    dialog = await screen.findByRole('dialog', { name: 'Clear all history?' });
    await user.click(within(dialog).getByRole('button', { name: 'Clear history' }));
    await waitFor(async () => expect(await loadHistory()).toHaveLength(0));
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    await renderView(<ClosedView />);
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Clear all/ })).toBeDisabled();
  });
});
