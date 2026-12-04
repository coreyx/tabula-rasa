import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BACKUP_STATUS_KEY, CRASH_RECOVERY_KEY } from '../../../background/backups';
import { sample } from '../../../core/__tests__/fixtures';
import { emptyState } from '../../../core/model';
import { createGroup } from '../../../core/ops';
import { packMirror } from '../../../core/safetynet';
import { loadSettings } from '../../../core/settings';
import { listSnapshots, takeSnapshot } from '../../../core/snapshots';
import type { ChromeFake } from '../../../../test/chrome-fake';
import { agentSnapshotText, BackupsView, backupIsStale } from '../BackupsView';
import { renderView } from './render';

const fake = () => chrome as unknown as ChromeFake;

describe('backupIsStale', () => {
  const now = Date.UTC(2026, 10, 30);
  it('is false when off, true on error or when overdue', () => {
    expect(backupIsStale('off', { lastBackupAt: null, lastBackupError: 'x' }, now)).toBe(false);
    expect(backupIsStale('daily', { lastBackupAt: null, lastBackupError: null }, now)).toBe(true);
    expect(backupIsStale('daily', { lastBackupAt: now - 3600_000, lastBackupError: null }, now)).toBe(false);
    expect(backupIsStale('daily', { lastBackupAt: now - 3 * 86400_000, lastBackupError: null }, now)).toBe(true);
    expect(backupIsStale('weekly', { lastBackupAt: now - 3 * 86400_000, lastBackupError: null }, now)).toBe(false);
    expect(backupIsStale('weekly', { lastBackupAt: now, lastBackupError: 'disk full' }, now)).toBe(true);
  });
});

describe('BackupsView snapshots', () => {
  async function setup() {
    const user = userEvent.setup();
    const r = await renderView(<BackupsView />, { state: sample() });
    await takeSnapshot('manual');
    // The view reloads on the snapIndex change.
    await screen.findByRole('row', { name: /Manual/ });
    return { user, ...r };
  }

  it('lists snapshots with reason and counts', async () => {
    await setup();
    const row = screen.getByRole('row', { name: /Manual/ });
    expect(row).toHaveTextContent('4 groups');
    expect(row).toHaveTextContent('5 tabs');
  });

  it('labels agent snapshots with the agent and its summary (AC 6.1)', async () => {
    await setup();
    await takeSnapshot('agent', { label: 'Sort research tabs', client: 'Claude Code' });
    const row = await screen.findByRole('row', { name: /Before an agent change/ });
    expect(row).toHaveTextContent('Claude Code: Sort research tabs');
    expect(row).toHaveTextContent('4 groups');
    expect(within(row).getByRole('button', { name: /Restore snapshot from/ })).toBeInTheDocument();
  });

  it('words an agent snapshot with only one of its names', () => {
    expect(agentSnapshotText({ client: 'Claude Code' })).toBe('Claude Code');
    expect(agentSnapshotText({ label: 'Tidy up' })).toBe('Tidy up');
    expect(agentSnapshotText({})).toBe('');
  });

  it('takes a snapshot on demand', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: /Take a snapshot now/ }));
    await waitFor(() => expect(screen.getAllByRole('row', { name: /Manual/ })).toHaveLength(2));
  });

  it('restores a snapshot (taking one first) and the restore can be undone', async () => {
    const { user, store } = await setup();
    await store.apply('Add', (s) => createGroup(s, { id: 'extra', title: 'Extra', tabs: [] }));
    expect(store.getState().groups.extra).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Restore snapshot from/ }));
    await waitFor(() => expect(store.getState().groups.extra).toBeUndefined());
    expect(Object.keys(store.getState().groups).sort()).toEqual(['g1', 'g2', 'g3', 'g4']);
    // A safety snapshot of the pre-restore library (5 groups) was taken.
    expect((await listSnapshots()).some((m) => m.groups === 5)).toBe(true);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store.getState().groups.extra).toBeDefined());
  });

  it('deletes a snapshot and undo puts it back', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: /^Delete snapshot from/ }));
    await waitFor(() => expect(screen.queryByRole('row', { name: /Manual/ })).not.toBeInTheDocument());
    expect(await listSnapshots()).toHaveLength(0);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await listSnapshots()).toHaveLength(1));
    expect(await screen.findByRole('row', { name: /Manual/ })).toBeInTheDocument();
  });

  it('downloads a snapshot as a file', async () => {
    const { user } = await setup();
    const created: Blob[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = ((b: Blob) => (created.push(b), 'blob:x')) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => undefined;
    try {
      await user.click(screen.getByRole('button', { name: /^Download snapshot from/ }));
      await waitFor(() => expect(created).toHaveLength(1));
      const json = JSON.parse(await created[0].text());
      expect(json.app).toBe('tabula-rasa');
      expect(json.data.groups).toHaveLength(4);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('BackupsView data safety', () => {
  it('turns on the bookmark mirror after the permission is granted', async () => {
    const user = userEvent.setup();
    await renderView(<BackupsView />, { state: sample() });
    await user.click(await screen.findByRole('checkbox', { name: /bookmarks folder/ }));
    await waitFor(async () => expect((await loadSettings()).bookmarkMirror).toBe(true));
    expect(fake().permissions._granted.has('bookmarks')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Update the folder now' }));
    await waitFor(() => expect(fake()._bookmarks.some((b) => b.title === 'Tabula Rasa')).toBe(true));
    expect(fake()._bookmarks.some((b) => b.url === 'https://a.com/')).toBe(true);
  });

  it('leaves the bookmark mirror off when permission is refused', async () => {
    fake().permissions.request = async () => false;
    const user = userEvent.setup();
    await renderView(<BackupsView />, { state: sample() });
    await user.click(await screen.findByRole('checkbox', { name: /bookmarks folder/ }));
    expect(await screen.findByText(/needs permission to manage bookmarks/)).toBeInTheDocument();
    expect((await loadSettings()).bookmarkMirror).toBe(false);
    expect(screen.getByRole('checkbox', { name: /bookmarks folder/ })).not.toBeChecked();
  });

  it('schedules file backups and backs up now', async () => {
    const user = userEvent.setup();
    await renderView(<BackupsView />, { state: sample() });
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Save a backup file' }), 'daily');
    await waitFor(async () => expect((await loadSettings()).fileBackups).toBe('daily'));
    expect(fake().permissions._granted.has('downloads')).toBe(true);
    await user.click(screen.getByRole('button', { name: /Back up now/ }));
    await waitFor(() => expect(fake()._downloads).toHaveLength(1));
    expect(fake()._downloads[0].filename).toMatch(/^tabula-rasa-backups\/tabula-rasa-\d{4}-\d{2}-\d{2}\.json$/);
    expect(await screen.findByText(/Last backup:/)).toBeInTheDocument();
  });

  it('warns when a scheduled backup failed', async () => {
    await chrome.storage.local.set({ [BACKUP_STATUS_KEY]: { lastBackupAt: Date.now(), lastBackupError: 'Disk full' } });
    await renderView(<BackupsView />, { state: sample(), settings: { fileBackups: 'weekly' } });
    expect(await screen.findByText('The last scheduled backup failed: Disk full')).toBeInTheDocument();
  });

  it('offers to restore from the sync safety net when the library is empty', async () => {
    const mirrorSource = sample();
    await chrome.storage.sync.set(packMirror(mirrorSource));
    const user = userEvent.setup();
    const { store } = await renderView(<BackupsView />, { state: emptyState() });
    expect(await screen.findByText(/Last mirrored/)).toHaveTextContent('4 of 4 groups, 5 tabs');
    await user.click(await screen.findByRole('button', { name: 'Restore from sync' }));
    await waitFor(() => expect(Object.keys(store.getState().groups)).toHaveLength(4));
    expect(screen.queryByRole('button', { name: 'Restore from sync' })).not.toBeInTheDocument();
  });

  it('recovers tabs after a crash', async () => {
    await chrome.storage.local.set({
      [CRASH_RECOVERY_KEY]: {
        detectedAt: Date.now(),
        sessionAt: Date.now() - 60_000,
        windows: [{ tabs: [{ url: 'https://lost.example/', title: 'Lost' }] }, { tabs: [{ url: 'https://gone.example/', title: 'Gone', pinned: true }] }],
      },
    });
    const user = userEvent.setup();
    const { store } = await renderView(<BackupsView />, { state: sample() });
    expect(await screen.findByText(/ended unexpectedly/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save them as groups' }));
    await waitFor(() => expect(Object.keys(store.getState().groups)).toHaveLength(6));
    const urls = Object.values(store.getState().groups).flatMap((g) => g.tabs.map((t) => t.url));
    expect(urls).toContain('https://lost.example/');
    expect(urls).toContain('https://gone.example/');
    expect((await chrome.storage.local.get(CRASH_RECOVERY_KEY))[CRASH_RECOVERY_KEY]).toBeUndefined();
    expect(screen.queryByText(/ended unexpectedly/)).not.toBeInTheDocument();
  });

  it('toggles sync safety net and crash protection settings', async () => {
    const user = userEvent.setup();
    await renderView(<BackupsView />, { state: sample() });
    await user.click(await screen.findByRole('checkbox', { name: /sync storage/ }));
    await user.click(screen.getByRole('checkbox', { name: /after a crash/ }));
    await waitFor(async () => {
      const s = await loadSettings();
      expect(s.syncSafetyNet).toBe(false);
      expect(s.crashProtection).toBe(false);
    });
    expect(within(document.body).getByRole('heading', { name: 'Backups' })).toBeInTheDocument();
  });
});
