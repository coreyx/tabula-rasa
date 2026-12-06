/** User settings: defaults, normalisation and persistence (chrome.storage.local key "settings"). */

export const SETTINGS_KEY = 'settings';

export type Theme = 'system' | 'light' | 'dark';
export type Style = 'bold' | 'minimal';
export type Density = 'comfortable' | 'compact';
export type ToolbarAction = 'save' | 'dashboard' | 'popup';
export type RestoreWhere = 'current' | 'new' | 'smart';
export type ReduceMotion = 'system' | 'on' | 'off';
export type BackupSchedule = 'off' | 'daily' | 'weekly';
export type GroupSort = 'manual' | 'newest' | 'oldest' | 'title' | 'count';
export type TabSort = 'manual' | 'title' | 'domain';
export type StartupTab = 'saved' | 'starred' | 'closed';
/** What local agents may do through the connector: nothing, read the library, or read and change it (REQ-1). */
export type AgentAccess = 'off' | 'read' | 'write';
/**
 * Whether manual saves include incognito tabs: never, only after asking each time, or without asking. History,
 * backups and agent saves never include them, whatever this says.
 */
export type IncognitoSaving = 'off' | 'ask' | 'auto';

export interface Settings {
  // Saving
  toolbarAction: ToolbarAction;
  includePinned: boolean;
  includeGrouped: boolean;
  rejectDuplicates: boolean;
  saveInBackground: boolean;
  showSaveNotification: boolean;
  showContextMenus: boolean;
  closeOnSave: boolean;
  /** A save that takes tabs from several windows makes one group per window instead of one big group. */
  groupByWindow: boolean;
  /** Incognito tabs are written to the permanent library, so this is off unless the user opts in. */
  incognitoSaving: IncognitoSaving;
  excludedSites: string[];
  // Restoring
  removeAfterRestore: boolean;
  restoreWhere: RestoreWhere;
  restoreInBackground: boolean;
  restoreNativeGroups: boolean;
  // History
  historyEnabled: boolean;
  historyDays: number;
  // Backups
  snapshotLimit: number;
  syncSafetyNet: boolean;
  bookmarkMirror: boolean;
  fileBackups: BackupSchedule;
  fileBackupsKeep: number;
  crashProtection: boolean;
  // Agent access
  agentAccess: AgentAccess;
  agentSnapshotLimit: number;
  // Appearance
  theme: Theme;
  style: Style;
  density: Density;
  reduceMotion: ReduceMotion;
  showFavicons: boolean;
  showLivePanel: boolean;
  sidebarWidth: number;
  // View state that should persist
  groupSort: GroupSort;
  tabSort: TabSort;
  // General
  openDashboardOnStartup: boolean;
  startupTab: StartupTab;
  showWhatsNew: boolean;
  language: string; // 'auto' or a locale code
  onboarded: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  toolbarAction: 'popup',
  includePinned: false,
  includeGrouped: true,
  rejectDuplicates: false,
  saveInBackground: false,
  showSaveNotification: false,
  showContextMenus: true,
  closeOnSave: true,
  groupByWindow: true,
  incognitoSaving: 'off',
  excludedSites: [],
  removeAfterRestore: true,
  restoreWhere: 'smart',
  restoreInBackground: false,
  restoreNativeGroups: true,
  historyEnabled: true,
  historyDays: 30,
  snapshotLimit: 20,
  syncSafetyNet: true,
  bookmarkMirror: false,
  fileBackups: 'off',
  fileBackupsKeep: 10,
  crashProtection: true,
  agentAccess: 'off',
  agentSnapshotLimit: 20,
  theme: 'system',
  style: 'bold',
  density: 'comfortable',
  reduceMotion: 'system',
  showFavicons: true,
  showLivePanel: false,
  sidebarWidth: 280,
  groupSort: 'manual',
  tabSort: 'manual',
  openDashboardOnStartup: false,
  startupTab: 'saved',
  showWhatsNew: false,
  language: 'auto',
  onboarded: false,
};

const ENUMS: Partial<Record<keyof Settings, readonly string[]>> = {
  toolbarAction: ['save', 'dashboard', 'popup'],
  restoreWhere: ['current', 'new', 'smart'],
  theme: ['system', 'light', 'dark'],
  style: ['bold', 'minimal'],
  density: ['comfortable', 'compact'],
  reduceMotion: ['system', 'on', 'off'],
  fileBackups: ['off', 'daily', 'weekly'],
  groupSort: ['manual', 'newest', 'oldest', 'title', 'count'],
  tabSort: ['manual', 'title', 'domain'],
  startupTab: ['saved', 'starred', 'closed'],
  agentAccess: ['off', 'read', 'write'],
  incognitoSaving: ['off', 'ask', 'auto'],
};

/** Fewest and most agent snapshots kept, shared by the settings page and snapshot pruning (REQ-6.0.3). */
export const AGENT_SNAPSHOT_RANGE: readonly [number, number] = [5, 100];

/** Smallest and largest folder pane width in pixels, shared by the settings page and the drag handle. */
export const SIDEBAR_WIDTH_RANGE: readonly [number, number] = [180, 600];

const RANGES: Partial<Record<keyof Settings, readonly [number, number]>> = {
  historyDays: [1, 365],
  snapshotLimit: [1, 200],
  fileBackupsKeep: [1, 100],
  sidebarWidth: SIDEBAR_WIDTH_RANGE,
  agentSnapshotLimit: AGENT_SNAPSHOT_RANGE,
};

/** Merges stored values onto defaults, dropping anything of the wrong type or out of range. */
export function normalizeSettings(raw: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, excludedSites: [] };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = r[key];
    const def = DEFAULT_SETTINGS[key];
    if (v === undefined) continue;
    if (Array.isArray(def)) {
      if (Array.isArray(v)) (out as unknown as Record<string, unknown>)[key] = v.filter((x) => typeof x === 'string');
      continue;
    }
    if (typeof v !== typeof def) continue;
    const allowed = ENUMS[key];
    if (allowed && !allowed.includes(v as string)) continue;
    const range = RANGES[key];
    if (range && typeof v === 'number') {
      if (!Number.isFinite(v)) continue;
      (out as unknown as Record<string, unknown>)[key] = Math.min(range[1], Math.max(range[0], Math.round(v)));
      continue;
    }
    (out as unknown as Record<string, unknown>)[key] = v;
  }
  return out;
}

/** Normalises a site entered by the user ("https://www.Example.com/x" -> "example.com"). */
export function normalizeSite(input: string): string {
  let s = input.trim().toLowerCase();
  if (!s) return '';
  try {
    if (!/^[a-z][a-z0-9+.-]*:/.test(s)) s = 'https://' + s;
    s = new URL(s).hostname;
  } catch {
    return '';
  }
  return s.replace(/^www\./, '');
}

/** True if the URL's host is an excluded site or a subdomain of one. */
export function isExcluded(url: string, excludedSites: string[]): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return false;
  }
  return excludedSites.some((site) => host === site || host.endsWith('.' + site));
}

export async function loadSettings(storage: chrome.storage.StorageArea = chrome.storage.local): Promise<Settings> {
  const raw = await storage.get(SETTINGS_KEY);
  return normalizeSettings(raw[SETTINGS_KEY]);
}

export async function saveSettings(
  patch: Partial<Settings>,
  storage: chrome.storage.StorageArea = chrome.storage.local,
): Promise<Settings> {
  const cur = await loadSettings(storage);
  const next = normalizeSettings({ ...cur, ...patch });
  await storage.set({ [SETTINGS_KEY]: next });
  return next;
}

/** Calls cb with fresh settings whenever they change in any extension page. Returns an unsubscribe function. */
export function watchSettings(cb: (s: Settings) => void): () => void {
  const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[SETTINGS_KEY]) cb(normalizeSettings(changes[SETTINGS_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(fn);
  return () => chrome.storage.onChanged.removeListener(fn);
}
