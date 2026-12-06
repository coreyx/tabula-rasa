/**
 * Backups and data safety (REQ-16): auto snapshots, sync safety net, bookmark mirror, scheduled file backups and
 * crash protection.
 */
import { canonicalJson } from '../core/json';
import { childFolders, groupsInFolder, type Folder, type Id, type LibraryState } from '../core/model';
import { defaultGroupTitle } from '../core/ops';
import { RULES_KEY } from '../core/rules';
import { packMirror, readSyncMirror, SN_CHUNK_PREFIX, SN_META_KEY, syncRestoreOffer, type MirrorGroup } from '../core/safetynet';
import { loadSettings, SETTINGS_KEY, type Settings } from '../core/settings';
import { AUTO_SNAPSHOT_INTERVAL_MS, isLibraryKey, listSnapshots, pruneSnapshots, takeSnapshot } from '../core/snapshots';
import { CORE_KEY, GROUP_PREFIX, keysToState } from '../core/store';
import { errorMessage, loadedStore } from './common';
import { isNeverSaved, tabUrl } from './save';

export const SNAPSHOT_ALARM = 'snapshot-pending';
export const SAFETY_NET_ALARM = 'safety-net';
export const BOOKMARK_ALARM = 'bookmark-mirror';
export const FILE_BACKUP_ALARM = 'file-backup';
export const CRASH_ALARM = 'crash-session';

export const BOOKMARK_STATE_KEY = 'bookmarkMirror';
export const BOOKMARK_FOLDER_TITLE = 'Tabula Rasa';
export const BACKUP_STATUS_KEY = 'backupStatus';
export const CRASH_SESSION_KEY = 'crashSession';
export const CRASH_RECOVERY_KEY = 'crashRecovery';
/** Local: { running, at } — true while the browser session is running. */
export const RUN_STATE_KEY = 'runState';
/** Session: marks that this browser session has started (cleared by the browser on restart). */
export const SESSION_RUNNING_KEY = 'running';
/** Session: the local run state as found when this browser session started. */
export const PREV_RUN_STATE_KEY = 'prevRunState';

export const FILE_BACKUP_DIR = 'tabula-rasa-backups';

async function scheduleOnce(name: string, info: chrome.alarms.AlarmCreateInfo) {
  const existing = await chrome.alarms.get(name);
  if (!existing) await chrome.alarms.create(name, info);
}

// ---------------- Library changes ----------------

export function changedLibrary(changes: Record<string, unknown>): boolean {
  return Object.keys(changes).some(isLibraryKey);
}

/** Called on storage.onChanged for library keys: throttled auto snapshot, debounced sync and bookmark mirrors. */
export async function onLibraryChanged(now: number = Date.now(), settings?: Settings): Promise<void> {
  const s = settings ?? (await loadSettings());
  await autoSnapshot(now, s);
  if (s.syncSafetyNet) await scheduleOnce(SAFETY_NET_ALARM, { delayInMinutes: 0.5 });
  if (s.bookmarkMirror) await scheduleOnce(BOOKMARK_ALARM, { delayInMinutes: 1 });
}

/** Takes an auto snapshot unless one was taken in the last 5 minutes; then an alarm catches the latest state. */
export async function autoSnapshot(now: number = Date.now(), settings?: Settings) {
  const s = settings ?? (await loadSettings());
  const meta = await takeSnapshot('auto', { now });
  if (meta) {
    await pruneSnapshots(s.snapshotLimit);
    return meta;
  }
  const last = (await listSnapshots()).find((m) => m.reason === 'auto');
  if (last) await scheduleOnce(SNAPSHOT_ALARM, { when: last.at + AUTO_SNAPSHOT_INTERVAL_MS + 1000 });
  return null;
}

// ---------------- Sync safety net ----------------

/** Mirrors the most recent groups into sync storage. Never overwrites the mirror with an empty library. */
export async function updateSyncSafetyNet(now: number = Date.now()): Promise<'written' | 'unchanged' | 'empty' | 'error'> {
  try {
    const store = await loadedStore();
    const state = store.getState();
    if (!Object.keys(state.groups).length) return 'empty';
    const items = packMirror(state, now);
    const existing = await chrome.storage.sync.get(null);
    // Compare without the timestamp, and in a form that ignores key order: Chrome returns stored objects with their
    // keys sorted, so the stored `sn:meta` never has the key order that packMirror writes.
    const strip = (o: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(o)) {
        if (!k.startsWith(SN_CHUNK_PREFIX)) continue;
        out[k] = k === SN_META_KEY ? { ...(v as object), at: 0 } : v;
      }
      return canonicalJson(out);
    };
    if (strip(existing) === strip(items)) return 'unchanged';
    const stale = Object.keys(existing).filter((k) => k.startsWith(SN_CHUNK_PREFIX) && !(k in items));
    await chrome.storage.sync.set(items);
    if (stale.length) await chrome.storage.sync.remove(stale);
    return 'written';
  } catch (e) {
    console.warn('Tabula Rasa: sync safety net failed', e);
    return 'error';
  }
}

/** If the local library is empty and the sync mirror has groups, returns them so the dashboard can offer a restore. */
export async function checkSyncRestoreOffer(): Promise<MirrorGroup[] | null> {
  const raw = await chrome.storage.local.get(null);
  return syncRestoreOffer(keysToState(raw), await readSyncMirror());
}
export { syncRestoreOffer };

// ---------------- Bookmark mirror ----------------

async function hasPermission(name: chrome.runtime.ManifestPermission): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ permissions: [name] });
  } catch {
    return false;
  }
}

async function otherBookmarksId(): Promise<string> {
  try {
    const roots = await chrome.bookmarks.getChildren('0');
    const other =
      roots.find((n) => (n as { folderType?: string }).folderType === 'other') ??
      roots.find((n) => /other/i.test(n.title)) ??
      roots[1] ??
      roots[0];
    if (other) return other.id;
  } catch {
    /* fall back */
  }
  return '2';
}

/** Finds the mirror's folder by its remembered id, then by title under Other bookmarks; creates it if missing. */
export async function findOrCreateMirrorFolder(): Promise<string> {
  const raw = await chrome.storage.local.get(BOOKMARK_STATE_KEY);
  const remembered = (raw[BOOKMARK_STATE_KEY] as { folderId?: string } | undefined)?.folderId;
  if (remembered) {
    try {
      const [node] = await chrome.bookmarks.get(remembered);
      if (node && !node.url) return node.id;
    } catch {
      /* removed by the user */
    }
  }
  const parentId = await otherBookmarksId();
  let id: string | undefined;
  try {
    const found = await chrome.bookmarks.search({ title: BOOKMARK_FOLDER_TITLE });
    id = (found.find((n) => !n.url && n.parentId === parentId) ?? found.find((n) => !n.url))?.id;
  } catch {
    /* ignore */
  }
  if (!id) id = (await chrome.bookmarks.create({ parentId, title: BOOKMARK_FOLDER_TITLE })).id;
  await chrome.storage.local.set({ [BOOKMARK_STATE_KEY]: { folderId: id } });
  return id;
}

const groupLabel = (g: { title: string; createdAt: number }) => g.title.trim() || defaultGroupTitle(new Date(g.createdAt));

/**
 * Rebuilds the "Tabula Rasa" bookmarks folder from the library: one subfolder per folder (nested) and per group.
 * Only the contents of that one folder are touched.
 */
export async function rebuildBookmarkMirror(state?: LibraryState): Promise<'done' | 'no-permission' | 'error'> {
  if (!(await hasPermission('bookmarks'))) return 'no-permission';
  try {
    const lib = state ?? (await loadedStore()).getState();
    const rootId = await findOrCreateMirrorFolder();
    for (const child of await chrome.bookmarks.getChildren(rootId)) await chrome.bookmarks.removeTree(child.id);
    const addGroups = async (parentId: string, folderId: Id | null) => {
      for (const g of groupsInFolder(lib, folderId)) {
        const gid = (await chrome.bookmarks.create({ parentId, title: groupLabel(g) })).id;
        for (const t of g.tabs) await chrome.bookmarks.create({ parentId: gid, title: t.title || t.url, url: t.url }).catch(() => undefined);
      }
    };
    const addFolder = async (parentId: string, f: Folder) => {
      const id = (await chrome.bookmarks.create({ parentId, title: f.name })).id;
      for (const sub of childFolders(lib, f.id)) await addFolder(id, sub);
      await addGroups(id, f.id);
    };
    for (const f of childFolders(lib, null)) await addFolder(rootId, f);
    await addGroups(rootId, null);
    return 'done';
  } catch (e) {
    console.warn('Tabula Rasa: bookmark mirror failed', e);
    return 'error';
  }
}

// ---------------- Scheduled file backups ----------------

export interface BackupStatus {
  lastBackupAt: number | null;
  lastBackupError: string | null;
  lastErrorAt?: number;
  lastBackupFile?: string;
}

export async function loadBackupStatus(): Promise<BackupStatus> {
  const raw = await chrome.storage.local.get(BACKUP_STATUS_KEY);
  return { lastBackupAt: null, lastBackupError: null, ...(raw[BACKUP_STATUS_KEY] as Partial<BackupStatus> | undefined) };
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** The export JSON for file backups: { app, version, exportedAt, data: { core, groups, settings, rules } }. */
export async function buildBackupJson(now: number = Date.now()): Promise<string> {
  const raw = await chrome.storage.local.get(null);
  const groups = Object.entries(raw)
    .filter(([k, v]) => k.startsWith(GROUP_PREFIX) && v)
    .map(([, v]) => v);
  return JSON.stringify({
    app: 'tabula-rasa',
    version: 1,
    exportedAt: new Date(now).toISOString(),
    data: { core: raw[CORE_KEY] ?? null, groups, settings: raw[SETTINGS_KEY] ?? null, rules: raw[RULES_KEY] ?? [] },
  });
}

function base64Utf8(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const backupFilename = (now: number) => `${FILE_BACKUP_DIR}/tabula-rasa-${localDate(now)}.json`;

/** Deletes all but the newest `keep` backup files (only files in tabula-rasa-backups named tabula-rasa-*.json). */
export async function pruneFileBackups(keep: number): Promise<void> {
  const items = await chrome.downloads.search({
    filenameRegex: `${FILE_BACKUP_DIR}[\\\\/]tabula-rasa-[^\\\\/]*\\.json$`,
    orderBy: ['-startTime'],
  });
  const files = new Set<string>();
  for (const item of items) {
    const name = item.filename;
    if (!files.has(name) && files.size < keep) {
      files.add(name);
      continue;
    }
    // Older download entries for a file we keep (same name, overwritten) are only erased from the list.
    if (!files.has(name) && item.exists !== false) await chrome.downloads.removeFile(item.id).catch(() => undefined);
    await chrome.downloads.erase({ id: item.id }).catch(() => undefined);
  }
}

/** Writes a backup file to Downloads/tabula-rasa-backups and records the outcome in `backupStatus`. */
export async function runFileBackup(now: number = Date.now(), settings?: Settings): Promise<BackupStatus> {
  const s = settings ?? (await loadSettings());
  const status = await loadBackupStatus();
  try {
    if (!(await hasPermission('downloads'))) throw new Error('Permission to save files to Downloads was not granted.');
    const json = await buildBackupJson(now);
    const filename = backupFilename(now);
    await chrome.downloads.download({
      url: 'data:application/json;base64,' + base64Utf8(json),
      filename,
      conflictAction: 'overwrite',
      saveAs: false,
    });
    await pruneFileBackups(s.fileBackupsKeep);
    const next: BackupStatus = { ...status, lastBackupAt: now, lastBackupError: null, lastBackupFile: filename };
    delete next.lastErrorAt;
    await chrome.storage.local.set({ [BACKUP_STATUS_KEY]: next });
    return next;
  } catch (e) {
    const next: BackupStatus = { ...status, lastBackupError: errorMessage(e), lastErrorAt: now };
    await chrome.storage.local.set({ [BACKUP_STATUS_KEY]: next });
    return next;
  }
}

const PERIOD_MS = { daily: 24 * 60 * 60 * 1000, weekly: 7 * 24 * 60 * 60 * 1000 } as const;

/** Alarm handler: runs a file backup when the schedule says one is due. */
export async function runScheduledBackup(now: number = Date.now()): Promise<boolean> {
  const s = await loadSettings();
  if (s.fileBackups === 'off') return false;
  const status = await loadBackupStatus();
  // A small slack so an hourly check does not drift a backup to the next hour every day.
  if (status.lastBackupAt && now - status.lastBackupAt < PERIOD_MS[s.fileBackups] - 30 * 60 * 1000) return false;
  await runFileBackup(now, s);
  return true;
}

// ---------------- Crash protection ----------------

export interface SessionTab {
  url: string;
  title: string;
  favIconUrl?: string;
  pinned?: boolean;
}
export interface CrashSession {
  at: number;
  windows: { tabs: SessionTab[] }[];
}
export interface CrashRecovery {
  detectedAt: number;
  sessionAt: number;
  windows: { tabs: SessionTab[] }[];
}

/** Stores the tabs of all open windows under `crashSession`. */
export async function snapshotOpenWindows(now: number = Date.now()): Promise<CrashSession> {
  const wins = await chrome.windows.getAll({ populate: true });
  const windows = wins
    .filter((w) => (!w.type || w.type === 'normal') && !w.incognito)
    .map((w) => ({
      tabs: (w.tabs ?? [])
        .sort((a, b) => a.index - b.index)
        .filter((t) => !isNeverSaved(t))
        .map((t) => {
          const e: SessionTab = { url: tabUrl(t), title: t.title || tabUrl(t) };
          if (t.favIconUrl && !t.favIconUrl.startsWith('data:')) e.favIconUrl = t.favIconUrl;
          if (t.pinned) e.pinned = true;
          return e;
        }),
    }))
    .filter((w) => w.tabs.length);
  const session: CrashSession = { at: now, windows };
  await chrome.storage.local.set({ [CRASH_SESSION_KEY]: session });
  return session;
}

let runInit: Promise<void> | null = null;

/**
 * Runs once per worker start. On the first start of a browser session (no session flag), remembers the previous
 * run state for the startup crash check, then marks the browser as running.
 */
export function initRunState(now: number = Date.now()): Promise<void> {
  runInit ??= (async () => {
    const sess = await chrome.storage.session.get(SESSION_RUNNING_KEY);
    if (sess[SESSION_RUNNING_KEY]) return;
    const raw = await chrome.storage.local.get(RUN_STATE_KEY);
    await chrome.storage.session.set({ [SESSION_RUNNING_KEY]: true, [PREV_RUN_STATE_KEY]: raw[RUN_STATE_KEY] ?? null });
    await chrome.storage.local.set({ [RUN_STATE_KEY]: { running: true, at: now } });
  })().catch((e) => console.warn('Tabula Rasa: run state', e));
  return runInit;
}

export function resetRunStateForTests() {
  runInit = null;
}

export async function setRunning(running: boolean, now: number = Date.now()): Promise<void> {
  await chrome.storage.local.set({ [RUN_STATE_KEY]: { running, at: now } });
}

/** windows.onRemoved: when the last window closes, the browser is shutting down cleanly. */
export async function onWindowRemoved(): Promise<void> {
  const wins = await chrome.windows.getAll();
  if (!wins.some((w) => !w.type || w.type === 'normal')) await setRunning(false);
}

export async function onWindowCreated(): Promise<void> {
  await setRunning(true);
}

/**
 * runtime.onStartup: if the previous browser session did not shut down cleanly and its tabs are not open now,
 * stores `crashRecovery` for the dashboard to offer. Returns what was stored, if anything.
 */
export async function checkCrashOnStartup(now: number = Date.now()): Promise<CrashRecovery | null> {
  await initRunState(now);
  const sess = await chrome.storage.session.get(PREV_RUN_STATE_KEY);
  const prev = sess[PREV_RUN_STATE_KEY] as { running?: boolean } | null | undefined;
  await chrome.storage.session.remove(PREV_RUN_STATE_KEY);
  const settings = await loadSettings();
  if (!prev?.running || !settings.crashProtection) return null;
  const raw = await chrome.storage.local.get(CRASH_SESSION_KEY);
  const last = raw[CRASH_SESSION_KEY] as CrashSession | undefined;
  if (!last?.windows?.length) return null;
  const open = new Set((await chrome.tabs.query({})).map(tabUrl));
  const windows = last.windows.map((w) => ({ tabs: w.tabs.filter((t) => !open.has(t.url)) })).filter((w) => w.tabs.length);
  if (!windows.length) return null;
  const recovery: CrashRecovery = { detectedAt: now, sessionAt: last.at, windows };
  await chrome.storage.local.set({ [CRASH_RECOVERY_KEY]: recovery });
  return recovery;
}

// ---------------- Alarms ----------------

/** Creates or clears the periodic alarms to match settings. */
export async function syncBackupAlarms(settings?: Settings): Promise<void> {
  const s = settings ?? (await loadSettings());
  if (s.fileBackups === 'off') await chrome.alarms.clear(FILE_BACKUP_ALARM);
  else await scheduleOnce(FILE_BACKUP_ALARM, { delayInMinutes: 1, periodInMinutes: 60 });
  if (s.crashProtection) await scheduleOnce(CRASH_ALARM, { delayInMinutes: 1, periodInMinutes: 5 });
  else await chrome.alarms.clear(CRASH_ALARM);
}

/** Dispatches the backup alarms. Returns true if the alarm was one of them. */
export async function onBackupAlarm(name: string, now: number = Date.now()): Promise<boolean> {
  switch (name) {
    case SNAPSHOT_ALARM: {
      const s = await loadSettings();
      if (await takeSnapshot('auto', { now })) await pruneSnapshots(s.snapshotLimit);
      return true;
    }
    case SAFETY_NET_ALARM: {
      if ((await loadSettings()).syncSafetyNet) await updateSyncSafetyNet(now);
      return true;
    }
    case BOOKMARK_ALARM: {
      if ((await loadSettings()).bookmarkMirror) await rebuildBookmarkMirror();
      return true;
    }
    case FILE_BACKUP_ALARM:
      await runScheduledBackup(now);
      return true;
    case CRASH_ALARM:
      if ((await loadSettings()).crashProtection) await snapshotOpenWindows(now);
      return true;
  }
  return false;
}
