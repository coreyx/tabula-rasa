import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sample } from '../../../core/__tests__/fixtures';
import { ACTIVITY_KEY, dateKey, type Activity } from '../../../core/stats';
import { formatMemory, levelTitle, StatsView } from '../StatsView';
import { renderView } from './render';

const NOW = new Date(2026, 10, 30, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function activity(): Activity {
  const days: Activity['days'] = {};
  // Saved on 3 consecutive days ending today, plus a restore.
  days[dateKey(NOW)] = { saved: 5, restored: 2, closed: 5 };
  days[dateKey(NOW - DAY)] = { saved: 4, restored: 0, closed: 4 };
  days[dateKey(NOW - 2 * DAY)] = { saved: 3, restored: 0, closed: 3 };
  return { days, firstUse: NOW - 10 * DAY, allTime: { saved: 12, restored: 2, closed: 12 } };
}

describe('StatsView', () => {
  it('shows totals, level, memory estimate and streak', async () => {
    await chrome.storage.local.set({ [ACTIVITY_KEY]: activity() });
    await renderView(<StatsView />, { state: sample() });
    const tiles = await screen.findByText('Saved groups');
    expect(tiles.parentElement).toHaveTextContent('4');
    expect(screen.getByText('Saved tabs').parentElement).toHaveTextContent('5');
    expect(screen.getByText('Folders').parentElement).toHaveTextContent('3');
    expect(screen.getByText('Tabs saved, all time').parentElement).toHaveTextContent('12');
    // 12 saved -> level 2 (Tab Tamer), next level at 50.
    expect(screen.getByText(/Level 2 · Tab Tamer/)).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: 'Progress to the next level' });
    expect(bar).toHaveAttribute('aria-valuenow', '5');
    expect(screen.getByText('38 more saved tabs to level 3')).toBeInTheDocument();
    expect(screen.getByText('600 MB')).toBeInTheDocument();
    const streak = screen.getByRole('region', { name: 'Saving streak' });
    expect(within(streak).getByText('3 days')).toBeInTheDocument();
  });

  it('renders accessible charts with a data table', async () => {
    await chrome.storage.local.set({ [ACTIVITY_KEY]: activity() });
    await renderView(<StatsView />, { state: sample() });
    expect(await screen.findByRole('img', { name: 'In the last 30 days you saved 12 tabs and restored 2 tabs.' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '12 tabs saved in the last four weeks.' })).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(31);
  });

  it('lists top domains and achievements', async () => {
    await chrome.storage.local.set({ [ACTIVITY_KEY]: activity() });
    await renderView(<StatsView />, { state: sample() });
    const domains = await screen.findByRole('region', { name: 'Top sites in your saved tabs' });
    expect(within(domains).getAllByRole('listitem')).toHaveLength(5);
    expect(within(domains).getByText('a.com')).toBeInTheDocument();
    const ach = screen.getByRole('region', { name: /Achievements/ });
    const first = within(ach).getByText('First save').closest('li')!;
    expect(first).toHaveClass('on');
    expect(within(ach).getByText('Hundred club').closest('li')).not.toHaveClass('on');
    expect(within(ach).getByText('Welcome back').closest('li')).toHaveClass('on');
  });

  it('works with no activity at all', async () => {
    await renderView(<StatsView />);
    expect(await screen.findByText(/Level 1 · Newcomer/)).toBeInTheDocument();
    expect(screen.getByText('Save some tabs to see your top sites.')).toBeInTheDocument();
    expect(screen.getByText('0 MB')).toBeInTheDocument();
  });

  it('formats memory and level titles', () => {
    expect(formatMemory(500)).toBe('500 MB');
    expect(formatMemory(2048)).toBe('2 GB');
    expect(levelTitle(10, 'x')).toBe('Legend');
    expect(levelTitle(42, 'Fallback')).toBe('Fallback');
  });
});
