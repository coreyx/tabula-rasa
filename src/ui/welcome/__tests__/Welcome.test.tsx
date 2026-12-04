import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings } from '../../../core/settings';
import { Welcome } from '../Welcome';

let sent: unknown[];
let reply: unknown;

beforeEach(async () => {
  await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, onboarded: false } });
  sent = [];
  reply = { ok: true, groupIds: ['g'] };
  chrome.runtime.sendMessage = (async (msg: unknown) => {
    sent.push(msg);
    return reply;
  }) as typeof chrome.runtime.sendMessage;
});

const stepTitle = () => screen.getByRole('heading', { level: 2 });

describe('Welcome', () => {
  it('marks onboarding as done', async () => {
    render(<Welcome />);
    await waitFor(async () => expect((await loadSettings()).onboarded).toBe(true));
  });

  it('walks through the steps with Next and Back, moving focus to each step', async () => {
    const user = userEvent.setup();
    render(<Welcome />);
    expect(screen.getByRole('heading', { level: 1, name: 'Tabula Rasa' })).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 4')).toBeInTheDocument();
    expect(stepTitle()).toHaveTextContent('Save your tabs');
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByText(/Pin Tabula Rasa/)).toBeInTheDocument();
    // The toolbar button opens the save menu by default; the shortcut still saves the whole window.
    expect(screen.getByText(/toolbar to choose what to save, or press/)).toBeInTheDocument();
    expect(screen.getByText(/to save every tab in the window into a new, dated group/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 2 of 4')).toBeInTheDocument();
    expect(stepTitle()).toHaveTextContent('Find anything');
    expect(stepTitle()).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(stepTitle()).toHaveTextContent('Never lose a tab');
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Tabula Rasa' })).toHaveAttribute('href', 'dashboard.html');
    expect(screen.getByRole('link', { name: 'Import your tabs' })).toHaveAttribute('href', 'dashboard.html#/import');

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(stepTitle()).toHaveTextContent('Organize your way');
  });

  it('jumps to a step from the step list', async () => {
    const user = userEvent.setup();
    render(<Welcome />);
    const nav = screen.getByRole('navigation', { name: 'Steps' });
    const backup = within(nav).getByRole('button', { name: /Never lose a tab/ });
    await user.click(backup);
    expect(backup).toHaveAttribute('aria-current', 'step');
    expect(within(nav).getByRole('button', { name: /Save your tabs/ })).not.toHaveAttribute('aria-current');
    expect(screen.getByText('Step 4 of 4')).toBeInTheDocument();
  });

  it('shows the keyboard shortcuts from the browser', async () => {
    render(<Welcome />);
    expect(await screen.findByText('Ctrl+Shift+1')).toBeInTheDocument();
  });

  it('saves open tabs on request and reports the result', async () => {
    const user = userEvent.setup();
    render(<Welcome />);
    await user.click(screen.getByRole('button', { name: /Save my open tabs now/ }));
    expect(await screen.findByText('Saved! Your tabs are waiting in Tabula Rasa.')).toBeInTheDocument();
    expect(sent).toEqual([{ type: 'save', mode: 'all' }]);

    reply = { ok: true, groupIds: [] };
    await user.click(screen.getByRole('button', { name: /Save my open tabs now/ }));
    expect(await screen.findByText('There were no other tabs in this window to save.')).toBeInTheDocument();

    reply = { ok: false, error: 'Nope' };
    await user.click(screen.getByRole('button', { name: /Save my open tabs now/ }));
    expect(await screen.findByText('Couldn’t save your tabs: Nope')).toBeInTheDocument();
  });

  it('offers a way to skip the tour', () => {
    render(<Welcome />);
    expect(screen.getByRole('link', { name: 'Skip the tour' })).toHaveAttribute('href', 'dashboard.html');
  });
});
