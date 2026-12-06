import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState, type LibraryState } from '../../core/model';
import { createFolder, createGroup, renameGroup } from '../../core/ops';
import { SN_META_KEY, type MirrorMeta } from '../../core/safetynet';
import { listSnapshots, takeSnapshot } from '../../core/snapshots';
import { getStore, stateToKeys } from '../../core/store';
import {
  autoSnapshot,
  BACKUP_STATUS_KEY,
  backupFilename,
  BOOKMARK_ALARM,
  BOOKMARK_FOLDER_TITLE,
  BOOKMARK_STATE_KEY,
  buildBackupJson,
  changedLibrary,
  checkCrashOnStartup,
  checkSyncRestoreOffer,
  CRASH_ALARM,
  CRASH_RECOVERY_KEY,
  CRASH_SESSION_KEY,
  FILE_BACKUP_ALARM,
  initRunState,
  loadBackupStatus,
  onBackupAlarm,
  onLibraryChanged,
  onWindowCreated,
  onWindowRemoved,
  rebuildBookmarkMirror,
  resetRunStateForTests,
  RUN_STATE_KEY,
  runFileBackup,
  runScheduledBackup,
  SAFETY_NET_ALARM,
  SESSION_RUNNING_KEY,
  SNAPSHOT_ALARM,
  snapshotOpenWindows,
  syncBackupAlarms,
  updateSyncSafetyNet,
} from '../backups';
import { fake, resetBackground, setSettings } from './helpers';

beforeEach(resetBackground);

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

function library(groups = 2): LibraryState {
  let s = createFolder(emptyState(), { id: 'F', name: 'Work' });
  s = createFolder(s, { id: 'F2', name: 'Sub', parentId: 'F' });
  for (let i = 0; i < groups; i++) {
    s = createGroup(s, {
      id: 'g' + i,
      title: i === 0 ? '' : 'Group ' + i,
      folderId: i === 0 ? null : i === 1 ? 'F2' : 'F',
      tabs: [{ id: 't' + i, url: `https://s${i}.com/`, title: 'Site ' + i }],
      createdAt: 1000 + i,
    });
  }
  return s;
}

async function seed(s: LibraryState = library()) {
  await chrome.storage.local.set(stateToKeys(s));
}

describe('auto snapshots (acceptance 16.1)', () => {
  it('snapshots at most once per 5 minutes, schedules a catch-up alarm, and prunes to the limit', async () => {
    await seed();
    await setSettings({ snapshotLimit: 3 });
    expect(await autoSnapshot(0)).not.toBeNull();
    expect(await autoSnapshot(MIN)).toBeNull();
    expect(fake().alarms._alarms[SNAPSHOT_ALARM]).toMatchObject({ when: 5 * MIN + 1000 });
    await onBackupAlarm(SNAPSHOT_ALARM, 5 * MIN + 1000);
    for (let i = 2; i < 8; i++) await autoSnapshot(i * 10 * MIN);
    const list = await listSnapshots();
    expect(list).toHaveLength(3);
    expect(list[0].at).toBe(70 * MIN);
    expect(changedLibrary({ core: {} })).toBe(true);
    expect(changedLibrary({ 'g:x': {} })).toBe(true);
    expect(changedLibrary({ settings: {}, 'snap:1': {} })).toBe(false);
  });

  it('library changes schedule the sync and bookmark mirrors when enabled', async () => {
    await seed();
    await setSettings({ bookmarkMirror: true });
    await onLibraryChanged(0);
    expect(fake().alarms._alarms[SAFETY_NET_ALARM]).toBeDefined();
    expect(fake().alarms._alarms[BOOKMARK_ALARM]).toBeDefined();
    expect(await listSnapshots()).toHaveLength(1);
  });
});

describe('sync safety net', () => {
  it('mirrors the library into sync storage within limits, skipping unchanged writes and removing stale chunks', async () => {
    await seed();
    expect(await updateSyncSafetyNet(1)).toBe('written');
    const sync = fake().storage.sync.data;
    expect((sync[SN_META_KEY] as MirrorMeta).groups).toBe(2);
    expect(await updateSyncSafetyNet(2)).toBe('unchanged');
    sync['sn:9'] = ['stale'];
    expect(await updateSyncSafetyNet(3)).toBe('written');
    expect(sync['sn:9']).toBeUndefined();
  });

  it('skips the write when nothing changed even though Chrome reads stored keys back sorted', async () => {
    // Real Chrome returns stored objects with their keys sorted, so `sn:meta` reads back in a different key order
    // from the one packMirror writes. The comparison must not count that as a change.
    fake().storage.sync.sortKeys = true;
    await seed();
    expect(await updateSyncSafetyNet(1)).toBe('written');
    const sync = fake().storage.sync.data;
    expect(await updateSyncSafetyNet(2)).toBe('unchanged');
    expect((sync[SN_META_KEY] as MirrorMeta).at).toBe(1);
    await seed(renameGroup(library(), 'g1', 'Renamed'));
    expect(await updateSyncSafetyNet(3)).toBe('written');
    expect((sync[SN_META_KEY] as MirrorMeta).at).toBe(3);
  });

  it('keeps total size under 90 KB with a large library', async () => {
    let s = emptyState();
    for (let g = 0; g < 50; g++) {
      s = createGroup(s, {
        id: 'g' + g,
        tabs: Array.from({ length: 50 }, (_, i) => ({ id: `t${g}-${i}`, url: `https://example.com/${g}/${i}/${'p'.repeat(60)}`, title: 'T'.repeat(40) })),
      });
    }
    await seed(s);
    await updateSyncSafetyNet(1);
    expect(await fake().storage.sync.getBytesInUse()).toBeLessThan(92_000);
    for (const v of Object.values(fake().storage.sync.data)) expect(JSON.stringify(v).length).toBeLessThan(8192);
  });

  it('never overwrites the mirror with an empty library, and reports errors', async () => {
    expect(await updateSyncSafetyNet()).toBe('empty');
    await seed();
    fake().storage.sync.failNextSet = 1;
    expect(await updateSyncSafetyNet()).toBe('error');
  });

  it('acceptance 16.3: offers a restore when local data is empty and the mirror has groups', async () => {
    await seed();
    await updateSyncSafetyNet();
    expect(await checkSyncRestoreOffer()).toBeNull();
    await chrome.storage.local.clear();
    const offer = await checkSyncRestoreOffer();
    expect(offer!.map((g) => g.tabs[0].url).sort()).toEqual(['https://s0.com/', 'https://s1.com/']);
  });
});

describe('bookmark mirror (acceptance 16.4)', () => {
  it('needs the optional permission', async () => {
    await seed();
    expect(await rebuildBookmarkMirror()).toBe('no-permission');
    expect(fake()._bookmarks).toHaveLength(3);
  });

  it('creates and updates only its own folder', async () => {
    await seed();
    fake().permissions._granted.add('bookmarks');
    const mine = await chrome.bookmarks.create({ parentId: '2', title: 'My stuff' });
    await chrome.bookmarks.create({ parentId: mine.id, title: 'Keep me', url: 'https://keep.com/' });
    await chrome.bookmarks.create({ parentId: '1', title: BOOKMARK_FOLDER_TITLE, url: 'https://not-a-folder.com/' });
    const others = JSON.stringify(fake()._bookmarks);

    expect(await rebuildBookmarkMirror()).toBe('done');
    const root = fake()._bookmarks.find((b) => b.title === BOOKMARK_FOLDER_TITLE && !b.url)!;
    expect(root.parentId).toBe('2');
    const kids = (id: string) => fake()._bookmarks.filter((b) => b.parentId === id);
    const work = kids(root.id).find((b) => b.title === 'Work')!;
    expect(kids(work.id).map((b) => b.title)).toEqual(['Sub']);
    const sub = kids(work.id)[0];
    expect(kids(sub.id).map((b) => b.title)).toEqual(['Group 1']);
    expect(kids(kids(sub.id)[0].id)).toEqual([expect.objectContaining({ title: 'Site 1', url: 'https://s1.com/' })]);
    const unfiled = kids(root.id).find((b) => b.title !== 'Work')!;
    expect(unfiled.title).toBeTruthy(); // untitled group gets its date
    expect((await chrome.storage.local.get(BOOKMARK_STATE_KEY))[BOOKMARK_STATE_KEY]).toEqual({ folderId: root.id });

    // Update: rebuild again with a changed library; still one folder, others untouched.
    await getStore().load();
    await getStore().apply('x', (s) => createGroup(s, { id: 'n', title: 'New', tabs: [{ id: 'nt', url: 'https://n.com/', title: 'N' }] }));
    await rebuildBookmarkMirror();
    expect(fake()._bookmarks.filter((b) => b.title === BOOKMARK_FOLDER_TITLE && !b.url)).toHaveLength(1);
    expect(kids(root.id).map((b) => b.title)).toContain('New');
    const othersAfter = fake()._bookmarks.filter((b) => JSON.parse(others).some((o: { id: string }) => o.id === b.id));
    expect(JSON.stringify(othersAfter)).toBe(others);
  });

  it('finds its folder by title when the remembered id is gone', async () => {
    await seed();
    fake().permissions._granted.add('bookmarks');
    const existing = await chrome.bookmarks.create({ parentId: '2', title: BOOKMARK_FOLDER_TITLE });
    await chrome.storage.local.set({ [BOOKMARK_STATE_KEY]: { folderId: '9999' } });
    await rebuildBookmarkMirror();
    expect(fake()._bookmarks.filter((b) => b.title === BOOKMARK_FOLDER_TITLE)).toHaveLength(1);
    expect((await chrome.storage.local.get(BOOKMARK_STATE_KEY))[BOOKMARK_STATE_KEY]).toEqual({ folderId: existing.id });
  });

  it('reports errors', async () => {
    await seed();
    fake().permissions._granted.add('bookmarks');
    vi.spyOn(chrome.bookmarks, 'create').mockRejectedValue(new Error('x'));
    expect(await rebuildBookmarkMirror()).toBe('error');
  });
});

describe('file backups (acceptance 16.5)', () => {
  it('records an error without the downloads permission', async () => {
    const st = await runFileBackup(5);
    expect(st.lastBackupError).toMatch(/permission/i);
    expect(st.lastBackupAt).toBeNull();
    expect(fake()._downloads).toHaveLength(0);
  });

  it('writes a JSON backup as a data: URL into tabula-rasa-backups and keeps the last N', async () => {
    await seed();
    await chrome.storage.local.set({ rules: [{ id: 'r' }] });
    await setSettings({ fileBackupsKeep: 2 });
    fake().permissions._granted.add('downloads');
    const t0 = new Date(2026, 10, 1, 9).getTime();
    for (let d = 0; d < 4; d++) await runFileBackup(t0 + d * DAY);
    await runFileBackup(t0 + 3 * DAY + MIN); // same day again: overwrites that file
    const dl = fake()._downloads as unknown as { filename: string; url: string; exists: boolean; erased: boolean }[];
    expect(dl[0].filename).toBe('tabula-rasa-backups/tabula-rasa-2026-11-01.json');
    const live = dl.filter((d) => d.exists && !d.erased).map((d) => d.filename);
    expect(live).toEqual(['tabula-rasa-backups/tabula-rasa-2026-11-03.json', 'tabula-rasa-backups/tabula-rasa-2026-11-04.json']);
    // The overwritten same-day entry is erased from the list but its file is kept.
    expect(dl[3]).toMatchObject({ exists: true, erased: true });
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(dl[4].url.split(',')[1]), (c) => c.charCodeAt(0))));
    expect(json).toMatchObject({ app: 'tabula-rasa', version: 1, data: { rules: [{ id: 'r' }] } });
    expect(json.data.groups).toHaveLength(2);
    expect(json.data.core.folders.F.name).toBe('Work');
    const status = await loadBackupStatus();
    expect(status).toMatchObject({ lastBackupAt: t0 + 3 * DAY + MIN, lastBackupError: null, lastBackupFile: backupFilename(t0 + 3 * DAY) });
  });

  it('runs on schedule from the alarm', async () => {
    await seed();
    fake().permissions._granted.add('downloads');
    expect(await runScheduledBackup(0)).toBe(false); // off
    await setSettings({ fileBackups: 'daily' });
    await syncBackupAlarms();
    expect(fake().alarms._alarms[FILE_BACKUP_ALARM]).toMatchObject({ periodInMinutes: 60 });
    const t = 100 * DAY;
    expect(await onBackupAlarm(FILE_BACKUP_ALARM, t)).toBe(true);
    expect(fake()._downloads).toHaveLength(1);
    expect(await runScheduledBackup(t + 2 * 60 * MIN)).toBe(false);
    expect(await runScheduledBackup(t + DAY)).toBe(true);
    await setSettings({ fileBackups: 'weekly' });
    expect(await runScheduledBackup(t + 2 * DAY)).toBe(false);
    expect(await runScheduledBackup(t + 8 * DAY)).toBe(true);
    await setSettings({ fileBackups: 'off', crashProtection: false });
    await syncBackupAlarms();
    expect(fake().alarms._alarms[FILE_BACKUP_ALARM]).toBeUndefined();
    expect(fake().alarms._alarms[CRASH_ALARM]).toBeUndefined();
  });

  it('builds the export JSON with defaults for missing keys', async () => {
    const json = JSON.parse(await buildBackupJson(0));
    expect(json).toEqual({ app: 'tabula-rasa', version: 1, exportedAt: new Date(0).toISOString(), data: { core: null, groups: [], settings: null, rules: [] } });
    expect((await chrome.storage.local.get(BACKUP_STATUS_KEY))[BACKUP_STATUS_KEY]).toBeUndefined();
  });
});

describe('crash protection', () => {
  it('snapshots open windows every 5 minutes', async () => {
    fake()._openWindow([{ url: 'https://a.com/', pinned: true, favIconUrl: 'https://a.com/f.ico' }, { url: 'chrome://newtab/' }]);
    fake()._openWindow([{ url: 'chrome://newtab/' }]);
    await syncBackupAlarms();
    expect(fake().alarms._alarms[CRASH_ALARM]).toMatchObject({ periodInMinutes: 5 });
    await onBackupAlarm(CRASH_ALARM, 77);
    const s = (await chrome.storage.local.get(CRASH_SESSION_KEY))[CRASH_SESSION_KEY];
    expect(s).toEqual({ at: 77, windows: [{ tabs: [{ url: 'https://a.com/', title: 'Tab 0', favIconUrl: 'https://a.com/f.ico', pinned: true }] }] });
  });

  it('offers recovery after an unclean shutdown when the tabs are not open', async () => {
    // Previous session: running, never shut down cleanly.
    fake()._openWindow([{ url: 'https://a.com/' }, { url: 'https://b.com/' }]);
    await snapshotOpenWindows(10);
    await chrome.storage.local.set({ [RUN_STATE_KEY]: { running: true, at: 10 } });
    // New browser session: session storage is empty; only b.com came back.
    fake().storage.session.data = {};
    fake()._tabs.splice(0, 1);
    resetRunStateForTests();
    await initRunState(20);
    expect((await chrome.storage.session.get(SESSION_RUNNING_KEY))[SESSION_RUNNING_KEY]).toBe(true);
    const rec = await checkCrashOnStartup(30);
    expect(rec).toEqual({ detectedAt: 30, sessionAt: 10, windows: [{ tabs: [{ url: 'https://a.com/', title: 'Tab 0' }] }] });
    expect((await chrome.storage.local.get(CRASH_RECOVERY_KEY))[CRASH_RECOVERY_KEY]).toEqual(rec);
    // Checked once per browser session.
    expect(await checkCrashOnStartup(40)).toBeNull();
  });

  it('does not offer recovery after a clean shutdown, when tabs were restored, or when turned off', async () => {
    fake()._openWindow([{ url: 'https://a.com/' }]);
    await snapshotOpenWindows(10);
    await initRunState(10);
    // The last window closes: clean shutdown.
    await chrome.tabs.remove(fake()._tabs[0].id!);
    await onWindowRemoved();
    expect((await chrome.storage.local.get(RUN_STATE_KEY))[RUN_STATE_KEY]).toMatchObject({ running: false });
    fake().storage.session.data = {};
    resetRunStateForTests();
    expect(await checkCrashOnStartup(20)).toBeNull();

    // Unclean, but the browser restored the tabs itself.
    await onWindowCreated();
    fake()._openWindow([{ url: 'https://a.com/' }]);
    fake().storage.session.data = {};
    resetRunStateForTests();
    expect(await checkCrashOnStartup(30)).toBeNull();

    // Unclean, tabs missing, but crash protection is off.
    fake()._tabs.length = 0;
    await setSettings({ crashProtection: false });
    await chrome.storage.local.set({ [RUN_STATE_KEY]: { running: true } });
    fake().storage.session.data = {};
    resetRunStateForTests();
    expect(await checkCrashOnStartup(40)).toBeNull();
    expect(await onBackupAlarm(CRASH_ALARM)).toBe(true);
  });

  it('does nothing without a previous crash session', async () => {
    await chrome.storage.local.set({ [RUN_STATE_KEY]: { running: true } });
    expect(await checkCrashOnStartup(1)).toBeNull();
  });
});

describe('alarm dispatch', () => {
  it('handles each backup alarm and ignores others', async () => {
    await seed();
    await takeSnapshot('auto', { now: Date.now() });
    expect(await onBackupAlarm(SAFETY_NET_ALARM)).toBe(true);
    expect(fake().storage.sync.data[SN_META_KEY]).toBeDefined();
    fake().permissions._granted.add('bookmarks');
    await setSettings({ bookmarkMirror: true });
    expect(await onBackupAlarm(BOOKMARK_ALARM)).toBe(true);
    expect(fake()._bookmarks.some((b) => b.title === BOOKMARK_FOLDER_TITLE)).toBe(true);
    expect(await onBackupAlarm('something-else')).toBe(false);
  });
});
