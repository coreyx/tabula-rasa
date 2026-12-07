/** The optional "Support on Ko-fi" entry in the dashboard menu opens the support page in a new tab. */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ChromeFake } from '../../../../test/chrome-fake';
import { Store, stateToKeys } from '../../../core/store';
import { resetSettingsCache } from '../../hooks';
import { sampleState } from '../../__tests__/fixture';
import { SUPPORT_URL } from '../../links';
import { Dashboard } from '../Dashboard';

describe('support link in the dashboard menu', () => {
  it('opens the support page in a new tab', async () => {
    await chrome.storage.local.set(stateToKeys(sampleState()));
    resetSettingsCache();
    const store = new Store();
    await store.load();
    render(<Dashboard store={store} />);
    await screen.findByRole('navigation', { name: /folders/i });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Support on Ko-fi' }));
    await waitFor(() => expect((chrome as unknown as ChromeFake)._tabs.some((t) => t.url === SUPPORT_URL)).toBe(true));
    expect(SUPPORT_URL).toBe('https://ko-fi.com/coreystruzan');
  });
});
