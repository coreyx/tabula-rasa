/**
 * The recovery notice (REQ-7.0.3, AC 7.5): shown while the service worker's lock is set, with Restore, which puts the
 * library back to the snapshot from before the failed change, and Dismiss; both clear the lock.
 */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_LOCKED_KEY as SERVICE_LOCK_KEY } from '../../../background/agent/service';
import { sample } from '../../../core/__tests__/fixtures';
import { createGroup } from '../../../core/ops';
import { listSnapshots, takeSnapshot } from '../../../core/snapshots';
import { renderView } from '../../views/__tests__/render';
import { AGENT_LOCKED_KEY, AgentRecoveryNotice, type AgentLock } from '../AgentRecoveryNotice';

const TITLE = /An agent change could not be rolled back automatically/;

async function lockOf(): Promise<unknown> {
  return (await chrome.storage.session.get(AGENT_LOCKED_KEY))[AGENT_LOCKED_KEY];
}

/** Sets the lock as the service worker does when a rollback fails. */
async function lock(value: AgentLock) {
  await act(async () => {
    await chrome.storage.session.set({ [AGENT_LOCKED_KEY]: value });
  });
}

/** Renders the notice with the lock set to `lock` (or unset), as the service worker leaves it. */
async function setup(lock?: AgentLock) {
  const user = userEvent.setup();
  if (lock) await chrome.storage.session.set({ [AGENT_LOCKED_KEY]: lock });
  const r = await renderView(<AgentRecoveryNotice />, { state: sample() });
  return { user, ...r };
}

describe('agent recovery notice', () => {
  it('uses the same session key as the service worker', () => {
    expect(AGENT_LOCKED_KEY).toBe(SERVICE_LOCK_KEY);
  });

  it('shows nothing while agent changes are not paused, and appears when the lock is set', async () => {
    await setup();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await lock({ at: 1, snapshotTs: 2 });
    expect(await screen.findByRole('alert')).toHaveTextContent(TITLE);
  });

  it('restores the snapshot from before the failed change and clears the lock (AC 7.5)', async () => {
    const { user, store } = await setup();
    const snap = await takeSnapshot('agent', { label: 'Tidy', client: 'Claude Code' });
    await lock({ at: 1, snapshotTs: snap!.ts });
    // The library changed after the snapshot, as a half-applied change would leave it.
    await store.apply('Partial', (s) => createGroup(s, { id: 'partial', title: 'Partial', tabs: [] }));
    expect(await screen.findByRole('alert')).toHaveTextContent(TITLE);
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(store.getState().groups.partial).toBeUndefined());
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(await lockOf()).toBeUndefined();
    // The library as it was is kept too, and Undo brings it back.
    expect((await listSnapshots()).some((m) => m.reason === 'manual' && m.groups === 5)).toBe(true);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store.getState().groups.partial).toBeDefined());
  });

  it('dismisses without changing the library', async () => {
    const { user, store } = await setup({ at: 1, snapshotTs: 2 });
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(await lockOf()).toBeUndefined();
    expect(Object.keys(store.getState().groups)).toHaveLength(4);
  });

  it('keeps the notice when the snapshot is gone', async () => {
    const { user } = await setup({ at: 1, snapshotTs: 12345 });
    await user.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(await screen.findByText(/no longer kept/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(await lockOf()).toBeDefined();
  });

  it('keeps the notice when the restore fails', async () => {
    const { user, store } = await setup();
    const snap = await takeSnapshot('agent');
    await lock({ at: 1, snapshotTs: snap!.ts });
    vi.spyOn(store, 'replaceAll').mockRejectedValue(new Error('quota'));
    await user.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(await screen.findByText(/Couldn’t restore/)).toBeInTheDocument();
    expect(await lockOf()).toBeDefined();
  });

  it('has no accessibility violations', async () => {
    const { container } = await setup({ at: 1, snapshotTs: 2 });
    await screen.findByRole('alert');
    const r = await axe.run(container);
    expect(r.violations).toEqual([]);
  });
});
