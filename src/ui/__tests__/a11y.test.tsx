/**
 * AC 25.2: automated axe checks report no serious or critical violations on the dashboard. jsdom has no layout or
 * computed colours, so contrast is checked in the end-to-end run against real Chromium (e2e/a11y.spec.ts); everything
 * else (roles, names, labels, ARIA validity, landmarks) is checked here on every dashboard view.
 */
import { act, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { Store, stateToKeys } from '../../core/store';
import { Dashboard } from '../dashboard/Dashboard';
import { resetSettingsCache } from '../hooks';
import { sampleState } from './fixture';

async function serious(): Promise<string[]> {
  const res = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false } },
    resultTypes: ['violations'],
  });
  return res.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')})`);
}

async function mountAt(hash: string) {
  location.hash = hash;
  await chrome.storage.local.set(stateToKeys(sampleState()));
  resetSettingsCache();
  const store = new Store();
  await store.load();
  const utils = render(<Dashboard store={store} />);
  await screen.findByRole('main');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return utils;
}

describe('axe on the dashboard', () => {
  for (const [name, hash] of [
    ['saved groups', '#/saved'],
    ['recently closed', '#/closed'],
    ['statistics', '#/stats'],
    ['backups', '#/backups'],
    ['settings', '#/settings'],
    ['import and export', '#/import'],
  ] as const) {
    it(`has no serious violations: ${name}`, async () => {
      const { unmount } = await mountAt(hash);
      expect(await serious()).toEqual([]);
      unmount();
    });
  }
});
