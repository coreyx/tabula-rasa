/** Small helpers shared by the dashboard views (Recently closed, Stats, Backups, Settings, Import/Export). */
import { childFolders, type Id, type LibraryState } from '../../core/model';
import { t } from '../i18n';

/** Saves text as a file through a Blob and a temporary <a download> (no downloads permission needed). */
export function downloadText(filename: string, text: string, mime = 'text/plain'): boolean {
  try {
    const blob = new Blob([text], { type: mime + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (e) {
    console.warn('Tabula Rasa: download failed', e);
    return false;
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Locale-independent stamp for file names: 2026-11-30-1430. */
export function fileStamp(ts: number = Date.now()): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/**
 * Asks for an optional permission (resolves true at once when already granted). Call it first thing in a click
 * handler: Chrome needs the user gesture, which an earlier await could lose.
 */
export async function requestPermission(name: 'bookmarks' | 'downloads'): Promise<boolean> {
  try {
    return await chrome.permissions.request({ permissions: [name] });
  } catch (e) {
    console.warn('Tabula Rasa: permission request failed', e);
    return false;
  }
}

export async function hasPermission(name: 'bookmarks' | 'downloads'): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ permissions: [name] });
  } catch {
    return false;
  }
}

/** Folders in tree order with their depth, for <select> pickers. */
export function folderOptions(state: LibraryState): { id: Id; label: string; depth: number }[] {
  const out: { id: Id; label: string; depth: number }[] = [];
  const seen = new Set<Id>();
  const walk = (parentId: Id | null, depth: number) => {
    for (const f of childFolders(state, parentId)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push({ id: f.id, label: f.name, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** Label for a <option>: indented with non-breaking spaces so nesting shows in a native select. */
export const indentLabel = (label: string, depth: number) => '  '.repeat(depth) + label;

/** Local midnight of the day containing `t`, shifted by `days` calendar days. */
export function startOfDay(ts: number, days = 0): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** "Today", "Yesterday" or a long date for a day heading. */
export function dayLabel(dayStart: number, now: number = Date.now()): string {
  const today = startOfDay(now);
  if (dayStart === today) return t('vToday', 'Today');
  if (dayStart === startOfDay(now, -1)) return t('vYesterday', 'Yesterday');
  const d = new Date(dayStart);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export const formatTime = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export const formatDateTime = (ts: number) =>
  new Date(ts).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Human file size: 512 B, 12.3 KB, 4.5 MB. */
export function formatBytes(n: number): string {
  if (n < 1024) return t('vBytes', '$1 B', [n]);
  if (n < 1024 * 1024) return t('vKilobytes', '$1 KB', [(n / 1024).toFixed(1)]);
  return t('vMegabytes', '$1 MB', [(n / (1024 * 1024)).toFixed(1)]);
}

/** Relative age for status lines ("5 minutes ago", "3 days ago"). */
export function ago(ts: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return t('vAgoNow', 'just now');
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? t('vAgoMinute', '1 minute ago') : t('vAgoMinutes', '$1 minutes ago', [m]);
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? t('vAgoHour', '1 hour ago') : t('vAgoHours', '$1 hours ago', [h]);
  const d = Math.round(h / 24);
  return d === 1 ? t('vAgoDay', '1 day ago') : t('vAgoDays', '$1 days ago', [d]);
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** Subscribes to chrome.storage.onChanged for some local keys. Returns an unsubscribe function. */
export function onLocalKeys(keys: string[] | ((key: string) => boolean), cb: () => void): () => void {
  const match = typeof keys === 'function' ? keys : (k: string) => keys.includes(k);
  const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && Object.keys(changes).some(match)) cb();
  };
  try {
    chrome.storage.onChanged.addListener(fn);
  } catch {
    return () => undefined;
  }
  return () => chrome.storage.onChanged.removeListener(fn);
}
