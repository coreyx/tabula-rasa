/** Backups and data safety (REQ-16): snapshots, sync safety net, bookmark mirror, file backups, crash recovery. */
import { useCallback, useEffect, useState } from 'react';
import {
  BACKUP_STATUS_KEY,
  CRASH_RECOVERY_KEY,
  FILE_BACKUP_DIR,
  loadBackupStatus,
  rebuildBookmarkMirror,
  runFileBackup,
  type BackupStatus,
  type CrashRecovery,
} from '../../background/backups';
import { exportJson } from '../../core/io';
import { newId, type SavedTab } from '../../core/model';
import { createGroup, defaultGroupTitle } from '../../core/ops';
import { mirrorGroupsToState, readSyncMirror, syncRestoreOffer, type SyncMirror } from '../../core/safetynet';
import {
  deleteSnapshot,
  getSnapshot,
  listSnapshots,
  pruneSnapshots,
  SNAPSHOT_INDEX_KEY,
  snapshotKey,
  snapshotToState,
  takeSnapshot,
  type Snapshot,
  type SnapshotMeta,
  type SnapshotReason,
} from '../../core/snapshots';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { useSettings } from '../hooks';
import { plural, t } from '../i18n';
import { useActions } from '../library/actions';
import { useLib } from '../library/context';
import { ago, downloadText, fileStamp, formatBytes, formatDateTime, hasPermission, onLocalKeys, requestPermission } from './util';
import '../styles/views.css';
import { Checkbox } from '../components/Checkbox';
import { Button, buttonClass, IconButton } from '../components/Button';

const DAY = 24 * 60 * 60 * 1000;

export function reasonLabel(r: SnapshotReason | string): string {
  switch (r) {
    case 'auto': return t('bkReasonAuto', 'Automatic');
    case 'update': return t('bkReasonUpdate', 'Before an update');
    case 'migration': return t('bkReasonMigration', 'Before a data upgrade');
    case 'import': return t('bkReasonImport', 'Before an import');
    case 'delete-all': return t('bkReasonDeleteAll', 'Before deleting everything');
    case 'manual': return t('bkReasonManual', 'Manual');
    case 'agent': return t('bkReasonAgent', 'Before an agent change');
  }
  return r;
}

/** Which agent made the change an agent snapshot was taken before, and the summary it gave (REQ-6.0.4). */
export function agentSnapshotText(m: Pick<SnapshotMeta, 'client' | 'label'>): string {
  if (m.client && m.label) return t('bkAgentBoth', '$1: $2', [m.client, m.label]);
  return m.client || m.label || '';
}

/** True when scheduled file backups are on but none has succeeded within twice the schedule's period. */
export function backupIsStale(schedule: 'off' | 'daily' | 'weekly', status: BackupStatus, now: number = Date.now()): boolean {
  if (schedule === 'off') return false;
  if (status.lastBackupError) return true;
  const period = schedule === 'daily' ? DAY : 7 * DAY;
  return !status.lastBackupAt || now - status.lastBackupAt > 2 * period;
}

/** Puts a deleted snapshot back (record and index entry). */
async function putBackSnapshot(meta: SnapshotMeta, snap: Snapshot) {
  const raw = await chrome.storage.local.get(SNAPSHOT_INDEX_KEY);
  const idx = Array.isArray(raw[SNAPSHOT_INDEX_KEY]) ? (raw[SNAPSHOT_INDEX_KEY] as SnapshotMeta[]) : [];
  const next = [meta, ...idx.filter((m) => m.ts !== meta.ts)].sort((a, b) => b.ts - a.ts);
  await chrome.storage.local.set({ [snapshotKey(meta.ts)]: snap, [SNAPSHOT_INDEX_KEY]: next });
}

export function BackupsView() {
  const { store, state } = useLib();
  const actions = useActions();
  const toast = useToast();
  const [settings, setSettings] = useSettings();
  const [snaps, setSnaps] = useState<SnapshotMeta[] | null>(null);
  const [status, setStatus] = useState<BackupStatus>({ lastBackupAt: null, lastBackupError: null });
  const [mirror, setMirror] = useState<SyncMirror | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [crash, setCrash] = useState<CrashRecovery | null>(null);
  const [perms, setPerms] = useState({ bookmarks: false, downloads: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [live, setLive] = useState('');

  const reload = useCallback(async () => {
    const [list, st, m, used, raw, bm, dl] = await Promise.all([
      listSnapshots().catch(() => [] as SnapshotMeta[]),
      loadBackupStatus().catch(() => ({ lastBackupAt: null, lastBackupError: null }) as BackupStatus),
      readSyncMirror().catch(() => null),
      chrome.storage.local.getBytesInUse(null).catch(() => null),
      chrome.storage.local.get(CRASH_RECOVERY_KEY).catch(() => ({}) as Record<string, unknown>),
      hasPermission('bookmarks'),
      hasPermission('downloads'),
    ]);
    setSnaps(list);
    setStatus(st);
    setMirror(m);
    setBytes(typeof used === 'number' ? used : null);
    const c = (raw as Record<string, unknown>)[CRASH_RECOVERY_KEY] as CrashRecovery | undefined;
    setCrash(c?.windows?.length ? c : null);
    setPerms({ bookmarks: bm, downloads: dl });
  }, []);

  useEffect(() => {
    void reload();
    const offLocal = onLocalKeys((k) => k === SNAPSHOT_INDEX_KEY || k === BACKUP_STATUS_KEY || k === CRASH_RECOVERY_KEY, () => void reload());
    const onSync = (changes: Record<string, unknown>, area: string) => {
      if (area === 'sync' && Object.keys(changes).some((k) => k.startsWith('sn:'))) void reload();
    };
    chrome.storage.onChanged.addListener(onSync);
    return () => {
      offLocal();
      chrome.storage.onChanged.removeListener(onSync);
    };
  }, [reload]);

  const announce = (msg: string) => setLive(msg);

  async function snapshotNow() {
    setBusy('snap');
    try {
      await takeSnapshot('manual');
      await pruneSnapshots(settings.snapshotLimit);
      announce(t('bkSnapTaken', 'Snapshot taken'));
      await reload();
    } catch {
      toast(t('bkSnapFailed', 'Couldn’t take a snapshot.'), { kind: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function restore(meta: SnapshotMeta) {
    setBusy('restore:' + meta.ts);
    try {
      const snap = await getSnapshot(meta.ts);
      const next = snap && snapshotToState(snap);
      if (!next) {
        toast(t('bkSnapUnreadable', 'That snapshot couldn’t be read.'), { kind: 'error' });
        return;
      }
      // Keep the current library too, in case the user wants it back after the undo history is gone.
      await takeSnapshot('manual');
      await pruneSnapshots(settings.snapshotLimit);
      const label = t('bkOpRestore', 'Restore snapshot from $1', [formatDateTime(meta.at)]);
      await store.replaceAll(label, next);
      toast(label, { onUndo: () => void store.undo() });
      announce(t('bkRestored', 'Snapshot restored'));
      await reload();
    } catch {
      toast(t('bkRestoreFailed', 'Couldn’t restore that snapshot. Your data wasn’t changed.'), { kind: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function download(meta: SnapshotMeta) {
    const snap = await getSnapshot(meta.ts);
    const st = snap && snapshotToState(snap);
    if (!st) {
      toast(t('bkSnapUnreadable', 'That snapshot couldn’t be read.'), { kind: 'error' });
      return;
    }
    downloadText(`tabula-rasa-snapshot-${fileStamp(meta.at)}.json`, exportJson(st, { exportedAt: meta.at }), 'application/json');
  }

  async function remove(meta: SnapshotMeta) {
    const snap = await getSnapshot(meta.ts);
    await deleteSnapshot(meta.ts);
    await reload();
    toast(t('bkSnapDeleted', 'Snapshot deleted'), snap ? { onUndo: () => void putBackSnapshot(meta, snap).then(reload) } : {});
  }

  async function toggleBookmarks(on: boolean) {
    if (on) {
      const ok = await requestPermission('bookmarks');
      if (!ok) {
        toast(t('bkBmDenied', 'The bookmark mirror needs permission to manage bookmarks.'), { kind: 'error' });
        return;
      }
      setSettings({ bookmarkMirror: true });
      announce(t('bkBmOn', 'Bookmark mirror turned on'));
    } else {
      setSettings({ bookmarkMirror: false });
      announce(t('bkBmOff', 'Bookmark mirror turned off. The bookmarks folder was left in place.'));
    }
    await reload();
  }

  async function rebuildBookmarks() {
    setBusy('bm');
    const r = await rebuildBookmarkMirror(store.getState());
    setBusy(null);
    if (r === 'done') announce(t('bkBmDone', 'Bookmarks folder updated'));
    else if (r === 'no-permission') toast(t('bkBmDenied', 'The bookmark mirror needs permission to manage bookmarks.'), { kind: 'error' });
    else toast(t('bkBmFailed', 'Couldn’t update the bookmarks folder.'), { kind: 'error' });
  }

  async function setSchedule(v: 'off' | 'daily' | 'weekly') {
    if (v !== 'off') {
      const ok = await requestPermission('downloads');
      if (!ok) {
        toast(t('bkDlDenied', 'Scheduled backups need permission to save files to Downloads.'), { kind: 'error' });
        return;
      }
    }
    setSettings({ fileBackups: v });
    await reload();
  }

  async function backupNow() {
    const ok = await requestPermission('downloads');
    if (!ok) {
      toast(t('bkDlDenied', 'Scheduled backups need permission to save files to Downloads.'), { kind: 'error' });
      return;
    }
    setBusy('file');
    try {
      const st = await runFileBackup(Date.now(), settings);
      setStatus(st);
      if (st.lastBackupError) toast(t('bkFileFailed', 'Backup failed: $1', [st.lastBackupError]), { kind: 'error' });
      else announce(t('bkFileDone', 'Backup saved to Downloads/$1', [FILE_BACKUP_DIR]));
      await reload();
    } finally {
      setBusy(null);
    }
  }

  async function restoreFromSync(groups: NonNullable<ReturnType<typeof syncRestoreOffer>>) {
    const ok = await actions.run(
      plural(groups.length, 'bkOpSyncOne', 'Restore 1 group from sync', 'bkOpSyncMany', 'Restore $1 groups from sync'),
      (s) => mirrorGroupsToState(groups, s),
    );
    if (ok) announce(t('bkSyncRestored', 'Groups restored from sync'));
  }

  async function recoverCrash(c: CrashRecovery) {
    const title = t('bkRecoveredTitle', 'Recovered $1', [defaultGroupTitle(new Date(c.sessionAt))]);
    const tabsTotal = c.windows.reduce((n, w) => n + w.tabs.length, 0);
    const ok = await actions.run(plural(tabsTotal, 'bkOpRecoverOne', 'Recover 1 tab', 'bkOpRecoverMany', 'Recover $1 tabs'), (s) =>
      c.windows.reduce((acc, w, i) => {
        const tabs: SavedTab[] = w.tabs.map((x) => ({
          id: newId(),
          url: x.url,
          title: x.title || x.url,
          ...(x.favIconUrl ? { favIconUrl: x.favIconUrl } : {}),
          ...(x.pinned ? { pinned: true } : {}),
        }));
        return createGroup(acc, { id: newId(), title: c.windows.length > 1 ? `${title} (${i + 1})` : title, tabs, createdAt: c.sessionAt });
      }, s),
    );
    if (ok) {
      await chrome.storage.local.remove(CRASH_RECOVERY_KEY);
      setCrash(null);
    }
  }

  async function dismissCrash() {
    await chrome.storage.local.remove(CRASH_RECOVERY_KEY);
    setCrash(null);
  }

  const offer = syncRestoreOffer(state, mirror);
  const stale = backupIsStale(settings.fileBackups, status);

  return (
    <section className="v-view v-backups" aria-labelledby="bk-title">
      <header className="v-head">
        <div>
          <h1 id="bk-title" className="v-title">
            {t('bkTitle', 'Backups')}
          </h1>
          <p className="v-sub">{t('bkSub', 'Tabula Rasa keeps copies of your saved tabs on this computer. Restoring a snapshot can be undone.')}</p>
        </div>
        <a className={buttonClass()} href="#/import">
          <Icon name="download" /> {t('bkExportLink', 'Export or import')}
        </a>
      </header>

      <p className="vh" role="status" aria-live="polite">
        {live}
      </p>

      {crash && (
        <div className="v-alert" role="alert">
          <p>
            <strong>{t('bkCrashHead', 'Your last browser session ended unexpectedly.')}</strong>{' '}
            {t('bkCrashBody', '$1 tabs from $2 windows weren’t reopened.', [crash.windows.reduce((n, w) => n + w.tabs.length, 0), crash.windows.length])}
          </p>
          <div className="v-actions">
            <Button variant="primary" onClick={() => void recoverCrash(crash)}>
              {t('bkCrashSave', 'Save them as groups')}
            </Button>
            <Button onClick={() => void dismissCrash()}>
              {t('bkCrashDismiss', 'Dismiss')}
            </Button>
          </div>
        </div>
      )}

      {offer && (
        <div className="v-alert" role="alert">
          <p>
            <strong>{t('bkSyncOfferHead', 'Your library is empty, but your browser’s sync storage has a copy.')}</strong>{' '}
            {plural(offer.length, 'bkSyncOfferOne', '1 group can be restored.', 'bkSyncOfferMany', '$1 groups can be restored.')}
          </p>
          <div className="v-actions">
            <Button variant="primary" onClick={() => void restoreFromSync(offer)}>
              {t('bkSyncRestore', 'Restore from sync')}
            </Button>
          </div>
        </div>
      )}

      {stale && (
        <div className="v-alert warn" role="alert">
          {status.lastBackupError
            ? t('bkStaleError', 'The last scheduled backup failed: $1', [status.lastBackupError])
            : t('bkStale', 'No scheduled backup has succeeded recently. Try “Back up now”.')}
        </div>
      )}

      <section className="v-card" aria-labelledby="bk-snaps">
        <div className="v-card-head">
          <h2 id="bk-snaps" className="v-card-title">
            {t('bkSnapshots', 'Snapshots')}
          </h2>
          <Button size="sm" disabled={busy === 'snap'} onClick={() => void snapshotNow()}>
            <Icon name="backup" /> {t('bkSnapNow', 'Take a snapshot now')}
          </Button>
        </div>
        <p className="v-sub">
          {t('bkSnapExplain', 'Taken automatically at most every 5 minutes while you make changes, and before updates, imports and deleting everything. Keeping the newest $1.', [
            settings.snapshotLimit,
          ])}
          {bytes !== null && <> {t('bkStorage', 'Storage used: $1.', [formatBytes(bytes)])}</>}
        </p>
        {snaps === null ? (
          <p className="v-empty">{t('bkLoading', 'Loading…')}</p>
        ) : !snaps.length ? (
          <p className="v-empty">{t('bkNoSnaps', 'No snapshots yet. One is taken shortly after your next change.')}</p>
        ) : (
          <table className="v-table v-snaps">
            <thead>
              <tr>
                <th scope="col">{t('bkWhen', 'When')}</th>
                <th scope="col">{t('bkWhy', 'Reason')}</th>
                <th scope="col">{t('bkContents', 'Contents')}</th>
                <th scope="col">
                  <span className="vh">{t('bkActions', 'Actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {snaps.map((m) => {
                const when = formatDateTime(m.at);
                return (
                  <tr key={m.ts}>
                    <th scope="row">
                      <time dateTime={new Date(m.at).toISOString()}>{when}</time>
                    </th>
                    <td>
                      {reasonLabel(m.reason)}
                      {m.reason === 'agent' && (m.client || m.label) && (
                        <span className="v-snap-agent">{agentSnapshotText(m)}</span>
                      )}
                    </td>
                    <td>
                      {plural(m.groups, 'bkGroupOne', '1 group', 'bkGroupMany', '$1 groups')} ·{' '}
                      {plural(m.tabs, 'bkTabOne', '1 tab', 'bkTabMany', '$1 tabs')}
                    </td>
                    <td className="v-cell-actions">
                      <Button
                       
                        size="sm" variant="primary"
                        disabled={busy === 'restore:' + m.ts}
                        onClick={() => void restore(m)}
                        aria-label={t('bkRestoreFrom', 'Restore snapshot from $1', [when])}
                      >
                        {t('bkRestore', 'Restore')}
                      </Button>
                      <IconButton
                       
                       
                        onClick={() => void download(m)}
                        aria-label={t('bkDownloadFrom', 'Download snapshot from $1', [when])}
                        title={t('bkDownload', 'Download')}
                      >
                        <Icon name="download" />
                      </IconButton>
                      <IconButton
                       
                        danger
                        onClick={() => void remove(m)}
                        aria-label={t('bkDeleteFrom', 'Delete snapshot from $1', [when])}
                        title={t('bkDelete', 'Delete')}
                      >
                        <Icon name="trash" />
                      </IconButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="v-card" aria-labelledby="bk-sync">
        <h2 id="bk-sync" className="v-card-title">
          {t('bkSync', 'Sync safety net')}
        </h2>
        <label className="v-switch">
          <Checkbox checked={settings.syncSafetyNet} onCheckedChange={(v) => setSettings({ syncSafetyNet: v })} />
          <span>{t('bkSyncToggle', 'Keep a copy of my most recent groups in the browser’s sync storage')}</span>
        </label>
        <p className="v-sub">
          {t('bkSyncExplain', 'Links and titles only, within the browser’s 100 KB sync limit. If your library is ever empty (after reinstalling, say), you can restore from it.')}
        </p>
        <p className="v-status">
          {mirror
            ? t('bkSyncStatus', 'Last mirrored $1: $2 of $3 groups, $4 tabs.', [
                ago(mirror.meta.at),
                mirror.meta.groups,
                mirror.meta.totalGroups,
                mirror.meta.tabs,
              ])
            : t('bkSyncNone', 'Nothing mirrored yet.')}
        </p>
      </section>

      <section className="v-card" aria-labelledby="bk-bm">
        <h2 id="bk-bm" className="v-card-title">
          {t('bkBookmarks', 'Bookmark mirror')}
        </h2>
        <label className="v-switch">
          <Checkbox checked={settings.bookmarkMirror} onCheckedChange={(v) => void toggleBookmarks(v)} />
          <span>{t('bkBmToggle', 'Mirror my saved groups into a “Tabula Rasa” bookmarks folder')}</span>
        </label>
        <p className="v-sub">
          {t('bkBmExplain', 'One-way: the folder is rebuilt from your library and nothing else in your bookmarks is touched. Turning it on asks for permission to manage bookmarks.')}
        </p>
        {settings.bookmarkMirror && (
          <div className="v-actions">
            {!perms.bookmarks && <span className="v-warn">{t('bkBmNoPerm', 'Permission is missing, so the folder isn’t being updated.')}</span>}
            <Button size="sm" disabled={busy === 'bm'} onClick={() => void rebuildBookmarks()}>
              {t('bkBmRebuild', 'Update the folder now')}
            </Button>
          </div>
        )}
      </section>

      <section className="v-card" aria-labelledby="bk-file">
        <h2 id="bk-file" className="v-card-title">
          {t('bkFiles', 'Backup files')}
        </h2>
        <div className="v-form-row">
          <label className="v-field">
            <span className="v-label">{t('bkSchedule', 'Save a backup file')}</span>
            <select value={settings.fileBackups} onChange={(e) => void setSchedule(e.target.value as 'off' | 'daily' | 'weekly')}>
              <option value="off">{t('bkNever', 'Never')}</option>
              <option value="daily">{t('bkDaily', 'Every day')}</option>
              <option value="weekly">{t('bkWeekly', 'Every week')}</option>
            </select>
          </label>
          <label className="v-field">
            <span className="v-label">{t('bkKeep', 'Files to keep')}</span>
            <input
              type="number"
              min={1}
              max={100}
              value={settings.fileBackupsKeep}
              onChange={(e) => {
                const n = Math.round(Number(e.target.value));
                if (Number.isFinite(n) && n >= 1 && n <= 100) setSettings({ fileBackupsKeep: n });
              }}
            />
          </label>
          <Button disabled={busy === 'file'} onClick={() => void backupNow()}>
            <Icon name="save" /> {t('bkBackupNow', 'Back up now')}
          </Button>
        </div>
        <p className="v-sub">{t('bkFilesExplain', 'Files go to Downloads/$1. This asks for permission to save files.', [FILE_BACKUP_DIR])}</p>
        <p className="v-status">
          {status.lastBackupAt
            ? t('bkLastBackup', 'Last backup: $1 ($2).', [formatDateTime(status.lastBackupAt), ago(status.lastBackupAt)])
            : t('bkNoBackup', 'No backup file saved yet.')}
          {settings.fileBackups !== 'off' && !perms.downloads && <> {t('bkDlNoPerm', 'Permission to save files is missing.')}</>}
        </p>
      </section>

      <section className="v-card" aria-labelledby="bk-crash">
        <h2 id="bk-crash" className="v-card-title">
          {t('bkCrash', 'Crash protection')}
        </h2>
        <label className="v-switch">
          <Checkbox checked={settings.crashProtection} onCheckedChange={(v) => setSettings({ crashProtection: v })} />
          <span>{t('bkCrashToggle', 'Remember my open tabs every 5 minutes and offer them back after a crash')}</span>
        </label>
      </section>
    </section>
  );
}
