/**
 * The Agent access settings section: the level and its permission request (AC 1.3), the status line (AC 1.4), the
 * setup block with the install command (REQ-2.0.3), the snapshot limit, and the log with restore and clear (AC 7.3,
 * 8.1, 8.3).
 */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { COUNT_KEYS, type AgentLogEntry } from '../../../agent/schemas';
import type { AgentStatus } from '../../../background/agent/connection';
import { sample } from '../../../core/__tests__/fixtures';
import { AGENT_LOG_KEY, listAgentLog } from '../../../core/agentlog';
import { createGroup } from '../../../core/ops';
import { loadSettings, type Settings } from '../../../core/settings';
import { listSnapshots, takeSnapshot } from '../../../core/snapshots';
import type { ChromeFake } from '../../../../test/chrome-fake';
import { AgentAccessSection, countsText, installCommand, resultText, statusText } from '../AgentAccessSection';
import { renderView } from './render';

const fake = () => chrome as unknown as ChromeFake;

function entry(over: Partial<AgentLogEntry> = {}): AgentLogEntry {
  return {
    id: 'c1',
    at: Date.UTC(2026, 11, 4, 12),
    client: { name: 'Claude Code', version: '2.0' },
    tool: 'apply_changes',
    summary: 'Sort research tabs',
    result: 'applied',
    counts: { groupsMoved: 3, foldersCreated: 1 },
    ...over,
  };
}

async function setup(settings: Partial<Settings> = {}, log: AgentLogEntry[] = []) {
  const user = userEvent.setup();
  if (log.length) await chrome.storage.local.set({ [AGENT_LOG_KEY]: log });
  const r = await renderView(<AgentAccessSection />, { state: sample(), settings });
  await screen.findByRole('group', { name: 'What agents may do' });
  return { user, ...r };
}

/** Publishes a status as the service worker would. */
async function publish(status: AgentStatus) {
  await act(async () => {
    await chrome.storage.session.set({ agentStatus: status });
  });
}

describe('agent access helpers', () => {
  it('builds the install command for this extension', () => {
    expect(installCommand('abc')).toBe('npm run mcp:install -- --extension-id abc');
  });

  it('describes every status', () => {
    expect(statusText(undefined, 'off')).toBe('Agent access is off.');
    expect(statusText({ state: 'off', clients: [] }, 'read')).toBe('Agent access is off.');
    expect(statusText(undefined, 'read')).toBe('Checking the connector…');
    expect(statusText({ state: 'not-installed', clients: [] }, 'read')).toMatch(/^Connector not installed/);
    expect(statusText({ state: 'waiting', clients: [] }, 'write')).toBe('Waiting for an agent');
    expect(
      statusText(
        {
          state: 'connected',
          clients: [
            { name: 'Claude Code', since: 1 },
            { name: 'Cursor', since: 2 },
          ],
        },
        'write',
      ),
    ).toBe('Connected: Claude Code, Cursor');
    expect(statusText({ state: 'busy', clients: [], message: 'Another profile.' }, 'read')).toBe('Another profile.');
    expect(statusText({ state: 'error', clients: [] }, 'read')).toMatch(/reported a problem/);
    expect(statusText({ state: 'restart-needed', clients: [] }, 'read')).toBe(
      'Chrome needs to restart Tabula Rasa to finish turning on agent access.',
    );
  });

  it('puts every count into words', () => {
    expect(countsText(undefined)).toBe('');
    expect(countsText({})).toBe('');
    expect(countsText({ groupsMoved: 1 })).toBe('1 group moved');
    const all = countsText(Object.fromEntries(COUNT_KEYS.map((k) => [k, 2])));
    expect(all.split(', ')).toHaveLength(COUNT_KEYS.length);
    expect(all).not.toMatch(/undefined/);
    const one = countsText(Object.fromEntries(COUNT_KEYS.map((k) => [k, 1])));
    expect(one.split(', ').every((p) => p.startsWith('1 '))).toBe(true);
  });

  it('says what happened to each logged request, with the reason for a refusal (AC 8.3)', () => {
    expect(resultText(entry())).toBe('Applied');
    expect(resultText(entry({ result: 'dry-run' }))).toMatch(/Dry run/);
    expect(resultText(entry({ result: 'rolled-back' }))).toMatch(/Rolled back/);
    expect(resultText(entry({ result: 'failed' }))).toBe('Failed');
    const why = (code?: string) => resultText(entry({ result: 'refused', code }));
    expect(why('read-only')).toBe('Refused: access is Read only');
    expect(why('conflict')).toMatch(/library had changed/);
    expect(why('invalid')).toMatch(/not valid/);
    expect(why('not-found')).toMatch(/no longer exists/);
    expect(why('locked')).toMatch(/locked group/);
    expect(why('too-large')).toMatch(/too large/);
    expect(why('recovery-needed')).toMatch(/paused/);
    expect(why('something-new')).toBe('Refused: something-new');
    expect(why(undefined)).toBe('Refused: no reason given');
  });
});

describe('AgentAccessSection', () => {
  it('offers Restart Tabula Rasa only when the extension needs a restart', async () => {
    const reload = vi.fn();
    (chrome.runtime as unknown as { reload: () => void }).reload = reload;
    const { user } = await setup({ agentAccess: 'read' });
    await publish({ state: 'waiting', clients: [] });
    expect(screen.queryByRole('button', { name: /Restart Tabula Rasa/ })).not.toBeInTheDocument();

    await publish({ state: 'restart-needed', clients: [], message: 'Chrome needs to restart Tabula Rasa to finish turning on agent access.' });
    expect(screen.getByText(/Chrome needs to restart Tabula Rasa to finish turning on agent access/)).toBeInTheDocument();
    expect(screen.getByText(/Restarting closes/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Restart Tabula Rasa/ }));
    expect(reload).toHaveBeenCalledTimes(1);

    await publish({ state: 'connected', clients: [{ name: 'Claude Code', since: 1 }] });
    expect(screen.queryByRole('button', { name: /Restart Tabula Rasa/ })).not.toBeInTheDocument();
  });

  it('starts Off with no Check again button', async () => {
    await setup();
    expect(screen.getByRole('radio', { name: /^Off/ })).toBeChecked();
    expect(screen.getByText('Agent access is off.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check again/ })).not.toBeInTheDocument();
  });

  it('asks for permission when turned on and saves the level', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('radio', { name: /^Read only/ }));
    await waitFor(async () => expect((await loadSettings()).agentAccess).toBe('read'));
    expect(fake().permissions._granted.has('nativeMessaging')).toBe(true);
    await user.click(screen.getByRole('radio', { name: /^Read and change/ }));
    await waitFor(async () => expect((await loadSettings()).agentAccess).toBe('write'));
    await user.click(screen.getByRole('radio', { name: /^Off/ }));
    await waitFor(async () => expect((await loadSettings()).agentAccess).toBe('off'));
  });

  it('stays Off when the permission is declined (AC 1.3)', async () => {
    const { user } = await setup();
    chrome.permissions.request = (async () => false) as unknown as typeof chrome.permissions.request;
    await user.click(screen.getByRole('radio', { name: /^Read and change/ }));
    expect(await screen.findByText(/needs permission to talk to the connector/)).toBeInTheDocument();
    expect((await loadSettings()).agentAccess).toBe('off');
    expect(screen.getByRole('radio', { name: /^Off/ })).toBeChecked();
  });

  it('treats a failed permission request as declined', async () => {
    const { user } = await setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    chrome.permissions.request = (async () => {
      throw new Error('not allowed');
    }) as unknown as typeof chrome.permissions.request;
    await user.click(screen.getByRole('radio', { name: /^Read only/ }));
    expect(await screen.findByText(/needs permission/)).toBeInTheDocument();
    expect((await loadSettings()).agentAccess).toBe('off');
    warn.mockRestore();
  });

  it('shows the status as the connector is installed and an agent connects (AC 1.4)', async () => {
    await setup({ agentAccess: 'write' });
    expect(screen.getByText('Checking the connector…')).toBeInTheDocument();
    await publish({ state: 'not-installed', clients: [] });
    expect(await screen.findByText(/^Connector not installed/)).toBeInTheDocument();
    // The setup steps are open while the connector is missing.
    expect(screen.getByText('Set up the connector').closest('details')).toHaveAttribute('open');
    await publish({ state: 'waiting', clients: [] });
    expect(await screen.findByText('Waiting for an agent')).toBeInTheDocument();
    await publish({ state: 'connected', clients: [{ name: 'Claude Code', since: 1 }], hostVersion: '0.1.0' });
    expect(await screen.findByText(/Connected: Claude Code/)).toHaveTextContent('(connector 0.1.0)');
    await publish({ state: 'wrong-extension', clients: [], message: 'Installed for a different copy.' });
    expect(await screen.findByText(/Installed for a different copy/)).toBeInTheDocument();
  });

  it('asks the service worker to check again', async () => {
    const { user } = await setup({ agentAccess: 'read' });
    const send = vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({ ok: true } as never);
    await user.click(screen.getByRole('button', { name: /Check again/ }));
    expect(send).toHaveBeenCalledWith({ type: 'agentCheckAgain' });
    await waitFor(() => expect(screen.getByRole('button', { name: /Check again/ })).toBeEnabled());
  });

  it('shows the extension ID and copies the install command (REQ-2.0.3)', async () => {
    const { user } = await setup();
    expect(screen.getByText('fakeextensionid')).toBeInTheDocument();
    expect(screen.getByText(installCommand('fakeextensionid'))).toBeInTheDocument();
    await user.click(screen.getByText('Set up the connector'));
    await user.click(screen.getByRole('button', { name: /^Copy/ }));
    expect(await screen.findByText('Install command copied.')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(installCommand('fakeextensionid'));
    expect(screen.getByRole('link', { name: 'Connector instructions' })).toHaveAttribute(
      'href',
      expect.stringMatching(/#agent-access$/),
    );
  });

  it('saves the agent snapshot limit', async () => {
    const { user } = await setup();
    const limit = screen.getByRole('spinbutton', { name: 'Agent snapshots to keep' });
    await user.clear(limit);
    await user.type(limit, '40');
    await user.tab();
    await waitFor(async () => expect((await loadSettings()).agentSnapshotLimit).toBe(40));
  });

  it('says when there are no agent changes', async () => {
    await setup();
    expect(await screen.findByText('No agent changes yet.')).toBeInTheDocument();
  });

  it('lists agent changes with their agent, summary, counts and result (AC 8.1, 8.3)', async () => {
    await setup({}, [
      entry(),
      entry({ id: 'c2', result: 'refused', code: 'read-only', summary: 'Delete old groups', counts: undefined }),
    ]);
    const applied = (await screen.findByText('Sort research tabs')).closest('li')!;
    expect(applied).toHaveTextContent('Claude Code');
    expect(applied).toHaveTextContent('Applied');
    expect(applied).toHaveTextContent('1 folder created, 3 groups moved');
    const refused = screen.getByText('Delete old groups').closest('li')!;
    expect(refused).toHaveTextContent('Refused: access is Read only');
    // Only applied changes with a snapshot can be restored.
    expect(screen.queryByRole('button', { name: /Restore to before “Delete old groups”/ })).not.toBeInTheDocument();
  });

  it('restores to before a change, and Undo reverses the restore (AC 7.3)', async () => {
    const { user, store } = await setup();
    const snap = await takeSnapshot('agent', { label: 'Add Extra', client: 'Claude Code' });
    await store.apply('Add', (s) => createGroup(s, { id: 'extra', title: 'Extra', tabs: [] }));
    await act(async () => {
      await chrome.storage.local.set({ [AGENT_LOG_KEY]: [entry({ summary: 'Add Extra', snapshotTs: snap!.ts })] });
    });
    await user.click(await screen.findByRole('button', { name: /Restore to before “Add Extra”/ }));
    await waitFor(() => expect(store.getState().groups.extra).toBeUndefined());
    expect(await screen.findByText('Library restored to before that change.')).toBeInTheDocument();
    // The library as it was before the restore is kept as a snapshot too.
    expect((await listSnapshots()).some((m) => m.reason === 'manual' && m.groups === 5)).toBe(true);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store.getState().groups.extra).toBeDefined());
  });

  it('says so when the snapshot is gone', async () => {
    const { user, store } = await setup({}, [entry({ snapshotTs: 12345 })]);
    await user.click(await screen.findByRole('button', { name: /Restore to before/ }));
    expect(await screen.findByText(/no longer kept/)).toBeInTheDocument();
    expect(Object.keys(store.getState().groups)).toHaveLength(4);
  });

  it('reports a restore that fails without changing the library', async () => {
    const { user, store } = await setup();
    const snap = await takeSnapshot('agent');
    await act(async () => {
      await chrome.storage.local.set({ [AGENT_LOG_KEY]: [entry({ snapshotTs: snap!.ts })] });
    });
    vi.spyOn(store, 'replaceAll').mockRejectedValue(new Error('quota'));
    await user.click(await screen.findByRole('button', { name: /Restore to before/ }));
    expect(await screen.findByText(/Couldn’t restore/)).toBeInTheDocument();
  });

  it('shows the recovery notice while agent changes are paused (AC 7.5)', async () => {
    await setup({ agentAccess: 'write' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => {
      await chrome.storage.session.set({ agentLocked: { at: 1, snapshotTs: 2 } });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('An agent change could not be rolled back automatically.');
  });

  it('shows the newest 20 changes until asked for all, and clears the log', async () => {
    const many = Array.from({ length: 25 }, (_, i) => entry({ id: `c${i}`, summary: `Change ${i}` }));
    const { user } = await setup({}, many);
    expect(await screen.findByText('Change 19')).toBeInTheDocument();
    expect(screen.queryByText('Change 20')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all 25' }));
    expect(screen.getByText('Change 24')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.queryByText('Change 24')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Clear log/ }));
    expect(await screen.findByText('No agent changes yet.')).toBeInTheDocument();
    expect(await listAgentLog()).toEqual([]);
  });

  it('has no serious accessibility violations', async () => {
    await setup({ agentAccess: 'write' }, [
      entry({ snapshotTs: 1 }),
      entry({ id: 'c2', result: 'refused', code: 'conflict' }),
    ]);
    await publish({ state: 'connected', clients: [{ name: 'Claude Code', since: 1 }] });
    await screen.findByText(/Connected: Claude Code/);
    const res = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
      resultTypes: ['violations'],
    });
    expect(res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual(
      [],
    );
  });
});
