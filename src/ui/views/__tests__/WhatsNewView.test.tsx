import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { loadSettings } from '../../../core/settings';
import { WhatsNewView } from '../WhatsNewView';
import { renderView } from './render';

describe('WhatsNewView', () => {
  it('shows the release notes for the installed version', async () => {
    await renderView(<WhatsNewView />);
    expect(screen.getByRole('heading', { name: 'What’s new', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('You’re using version 0.1.0.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Version 0\.1\.0/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Version 1\.0\.0/ })).toBeInTheDocument();
    expect(screen.getByText(/The first release on the Chrome Web Store/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(10);
    expect(screen.getByText(/No accounts, no tracking and no network access/)).toBeInTheDocument();
  });

  it('turns the what’s-new page off', async () => {
    const user = userEvent.setup();
    await renderView(<WhatsNewView />, { settings: { showWhatsNew: true } });
    const box = screen.getByRole('checkbox', { name: 'Show what’s new after an update' });
    expect(box).toBeChecked();
    await user.click(box);
    await waitFor(async () => expect((await loadSettings()).showWhatsNew).toBe(false));
    expect(box).not.toBeChecked();
  });
});
