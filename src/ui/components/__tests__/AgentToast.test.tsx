/**
 * The agent change toast (REQ-8.0.2, AC 8.2): a toast for each agent change applied while the page is open, naming
 * the agent and the summary, whose Undo reverses the change while it is still the newest one.
 */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AgentLogEntry } from '../../../agent/schemas';
import { sample } from '../../../core/__tests__/fixtures';
import { AGENT_LOG_KEY, appendAgentLog } from '../../../core/agentlog';
import { createGroup } from '../../../core/ops';
import { Store } from '../../../core/store';
import { renderView } from '../../views/__tests__/render';
import { agentToastText, AgentToast, undoAgentChange } from '../AgentToast';

function entry(over: Partial<AgentLogEntry> = {}): AgentLogEntry {
  return {
    id: 'c9',
    at: Date.UTC(2026, 11, 4, 12),
    client: { name: 'Claude Code' },
    tool: 'apply_changes',
    summary: 'Add a reading group',
    result: 'applied',
    counts: { groupsCreated: 1 },
    ...over,
  };
}

/** Renders the toast watcher and waits until it has read the log that was there when the page opened. */
async function setup(existing: AgentLogEntry[] = []) {
  const user = userEvent.setup();
  if (existing.length) await chrome.storage.local.set({ [AGENT_LOG_KEY]: existing });
  const r = await renderView(<AgentToast />, { state: sample() });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { user, ...r };
}

/** Does what the service worker does for an agent batch: applies it tagged with its change id, then logs it. */
async function agentChange(e: AgentLogEntry, groupId = 'reading') {
  await act(async () => {
    const worker = new Store();
    await worker.load();
    await worker.apply(e.summary, (s) => createGroup(s, { id: groupId, title: 'Reading', tabs: [] }), { tag: e.id });
    await appendAgentLog(e);
  });
}

describe('agent change toast', () => {
  it('names the agent and the summary', () => {
    expect(agentToastText(entry())).toBe('Claude Code changed your library: Add a reading group');
  });

  it('shows a toast whose Undo reverts the agent change (AC 8.2)', async () => {
    const { user, store } = await setup();
    await agentChange(entry());
    expect(await screen.findByText('Claude Code changed your library: Add a reading group')).toBeInTheDocument();
    await waitFor(() => expect(store.getState().groups.reading).toBeDefined());
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store.getState().groups.reading).toBeUndefined());
  });

  it('does not replay changes made before the page opened', async () => {
    await setup([entry({ id: 'old', summary: 'Something earlier' })]);
    await agentChange(entry());
    await screen.findByText(/Add a reading group/);
    expect(screen.queryByText(/Something earlier/)).not.toBeInTheDocument();
  });

  it('stays quiet for refused and dry-run requests', async () => {
    await setup();
    await act(async () => {
      await appendAgentLog(entry({ id: 'r1', result: 'refused', summary: 'Refused one' }));
      await appendAgentLog(entry({ id: 'd1', result: 'dry-run', summary: 'Dry one' }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText(/changed your library/)).not.toBeInTheDocument();
  });

  it('offers no Undo for an agent undo', async () => {
    await setup();
    await act(async () => {
      await appendAgentLog(entry({ id: 'u1', tool: 'undo_last_change', summary: 'Undo the last agent change' }));
    });
    expect(await screen.findByText(/Undo the last agent change/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('explains instead of undoing when another change came after it', async () => {
    const { user, store } = await setup();
    await agentChange(entry());
    await screen.findByText(/Add a reading group/);
    await waitFor(() => expect(store.getState().groups.reading).toBeDefined());
    await act(async () => {
      await store.apply('Add', (s) => createGroup(s, { id: 'mine', title: 'Mine', tabs: [] }));
    });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/Other changes came after that one/)).toBeInTheDocument();
    expect(store.getState().groups.reading).toBeDefined();
    expect(store.getState().groups.mine).toBeDefined();
  });

  it('reports an undo that fails', async () => {
    const { user, store } = await setup();
    await agentChange(entry());
    await screen.findByText(/Add a reading group/);
    await waitFor(() => expect(store.lastUndoTag()).toBe('c9'));
    vi.spyOn(store, 'undo').mockRejectedValue(new Error('quota'));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Couldn’t undo that change.')).toBeInTheDocument();
  });

  it('undoes only the change named, and only while it is the newest', async () => {
    const { store } = await setup();
    await store.apply('Tagged', (s) => createGroup(s, { id: 't', title: 'T', tabs: [] }), { tag: 'c1' });
    expect(await undoAgentChange(store, 'c2')).toBe(false);
    expect(store.getState().groups.t).toBeDefined();
    expect(await undoAgentChange(store, 'c1')).toBe(true);
    expect(store.getState().groups.t).toBeUndefined();
  });
});
