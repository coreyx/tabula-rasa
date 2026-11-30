/**
 * Recently closed tabs (REQ-13). Stored newest first under chrome.storage.local key "history".
 * Also holds the session-storage set of tab ids that Tabula Rasa is closing because it saved them,
 * so the service worker's tabs.onRemoved handler does not record those as "closed".
 */
import { newId, type Id } from './model';

export const HISTORY_KEY = 'history';
export const HISTORY_CAP = 5000;
/** chrome.storage.session key: tab ids being closed by a save (number[]). */
export const SAVING_TAB_IDS_KEY = 'savingTabIds';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ClosedEntry {
  id: Id;
  url: string;
  title: string;
  favIconUrl?: string;
  closedAt: number;
}

export type NewClosedEntry = Omit<ClosedEntry, 'id'> & { id?: Id };

type Area = chrome.storage.StorageArea;
const local = (): Area => chrome.storage.local;
const session = (): Area => chrome.storage.session;

function isEntry(v: unknown): v is ClosedEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return typeof e.id === 'string' && typeof e.url === 'string' && typeof e.title === 'string' && typeof e.closedAt === 'number';
}

/** Serialises read-modify-write cycles within one JS context (tab closes arrive in bursts). */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export async function loadHistory(storage: Area = local()): Promise<ClosedEntry[]> {
  const raw = await storage.get(HISTORY_KEY);
  const v = raw[HISTORY_KEY];
  return Array.isArray(v) ? v.filter(isEntry) : [];
}

async function update(storage: Area, fn: (list: ClosedEntry[]) => ClosedEntry[]): Promise<ClosedEntry[]> {
  return serial(async () => {
    const cur = await loadHistory(storage);
    const next = fn(cur);
    if (next !== cur) await storage.set({ [HISTORY_KEY]: next });
    return next;
  });
}

/** Adds one or more entries (kept newest first, capped at HISTORY_CAP). Returns the stored entries that were added. */
export async function addHistory(entry: NewClosedEntry | NewClosedEntry[], storage: Area = local()): Promise<ClosedEntry[]> {
  const added = (Array.isArray(entry) ? entry : [entry]).map((e) => {
    const out: ClosedEntry = { id: e.id ?? newId(), url: e.url, title: e.title || e.url, closedAt: e.closedAt };
    if (e.favIconUrl) out.favIconUrl = e.favIconUrl;
    return out;
  });
  if (!added.length) return [];
  await update(storage, (list) =>
    [...added, ...list].sort((a, b) => b.closedAt - a.closedAt).slice(0, HISTORY_CAP),
  );
  return added;
}

export async function removeHistory(ids: Id[], storage: Area = local()): Promise<void> {
  const doomed = new Set(ids);
  await update(storage, (list) => {
    const next = list.filter((e) => !doomed.has(e.id));
    return next.length === list.length ? list : next;
  });
}

export async function clearHistory(storage: Area = local()): Promise<void> {
  await serial(() => storage.set({ [HISTORY_KEY]: [] }));
}

/** Removes entries closed more than `days` days before `now`. Returns how many were removed. */
export async function purgeHistory(days: number, now: number = Date.now(), storage: Area = local()): Promise<number> {
  const cutoff = now - days * DAY_MS;
  let removed = 0;
  await update(storage, (list) => {
    const next = list.filter((e) => e.closedAt >= cutoff);
    removed = list.length - next.length;
    return removed ? next : list;
  });
  return removed;
}

/** True for URLs worth keeping in history (http, https, file). */
export function isHistoryWorthy(url: string | undefined): boolean {
  return !!url && /^(https?|file):/i.test(url);
}

// ---------- Tab ids being closed by a save ----------

async function readSaving(): Promise<number[]> {
  const raw = await session().get(SAVING_TAB_IDS_KEY);
  const v = raw[SAVING_TAB_IDS_KEY];
  return Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
}

/** Marks browser tab ids as being closed by Tabula Rasa (call BEFORE closing them). */
export function markTabsSaving(tabIds: number[]): Promise<void> {
  return serial(async () => {
    if (!tabIds.length) return;
    const cur = await readSaving();
    // Bounded so ids of tabs that never closed cannot pile up forever.
    const next = [...new Set([...cur, ...tabIds])].slice(-2000);
    await session().set({ [SAVING_TAB_IDS_KEY]: next });
  });
}

/** Returns true (and forgets the id) if the tab was closed by a save. */
export function consumeSavingTabId(tabId: number): Promise<boolean> {
  return serial(async () => {
    const cur = await readSaving();
    if (!cur.includes(tabId)) return false;
    await session().set({ [SAVING_TAB_IDS_KEY]: cur.filter((x) => x !== tabId) });
    return true;
  });
}

/** Removes ids from the saving set (e.g. when closing them failed). */
export function unmarkTabsSaving(tabIds: number[]): Promise<void> {
  return serial(async () => {
    const drop = new Set(tabIds);
    const cur = await readSaving();
    const next = cur.filter((x) => !drop.has(x));
    if (next.length !== cur.length) await session().set({ [SAVING_TAB_IDS_KEY]: next });
  });
}
