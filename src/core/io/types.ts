/** Shared types and input-hardening helpers for importers and exporters. */
import { TAB_GROUP_COLORS, type Group, type NativeGroupInfo, type TabGroupColor } from '../model';

export type ImportFormat = 'tabula-rasa' | 'reference' | 'pipe' | 'session-buddy' | 'tab-session-manager' | 'toby' | 'urls';

export const IMPORT_FORMATS: ImportFormat[] = ['tabula-rasa', 'reference', 'pipe', 'session-buddy', 'tab-session-manager', 'toby', 'urls'];

/** English labels for the import dialog (the UI may translate them). Other apps are named here for interoperability only. */
export const IMPORT_FORMAT_LABELS: Record<ImportFormat, string> = {
  'tabula-rasa': 'Tabula Rasa (JSON export)',
  reference: 'TheTab (JSON export)',
  pipe: 'OneTab (URL | Title)',
  'session-buddy': 'Session Buddy (JSON)',
  'tab-session-manager': 'Tab Session Manager (JSON)',
  toby: 'Toby (JSON)',
  urls: 'List of URLs',
};

export interface ImportedTab {
  url: string;
  title: string;
  favIconUrl?: string;
  pinned?: boolean;
  starred?: boolean;
  nativeGroup?: NativeGroupInfo;
}

/**
 * Imported entities carry temporary ids that are only meaningful inside one ImportResult. `applyImport` replaces them
 * with fresh ids. Array order is display order: groups top first; folders in sibling order.
 */
export interface ImportedGroup {
  id: string;
  title: string;
  /** Temporary id of an ImportedFolder, or null for the import root. */
  folderId: string | null;
  tabs: ImportedTab[];
  /** Temporary ids of ImportedTags. */
  tagIds: string[];
  createdAt?: number;
  updatedAt?: number;
  note?: string;
  starred?: boolean;
  locked?: boolean;
  collapsed?: boolean;
}

export interface ImportedFolder {
  id: string;
  name: string;
  parentId: string | null;
  color?: string;
  collapsed?: boolean;
  createdAt?: number;
}

export interface ImportedTag {
  id: string;
  name: string;
  color?: string;
}

export interface ImportResult {
  format: ImportFormat;
  groups: ImportedGroup[];
  folders: ImportedFolder[];
  tags: ImportedTag[];
  /** Entries (tabs, lines) that were dropped as invalid or unsafe. */
  skipped: number;
  /** Raw settings from a Tabula Rasa export; normalise before use. */
  settings?: unknown;
  /** Raw auto-sort rules from a Tabula Rasa export; validate before use. */
  rules?: unknown;
  /** Raw closed-tab history from a Tabula Rasa export. */
  history?: unknown;
  /** Ids of default tags (e.g. "tag-work") the exporting user had deleted (Tabula Rasa format only; used by Replace). */
  deletedDefaultTags?: string[];
}

// ---------------- Limits and sanitising ----------------

export const MAX_TITLE = 2000;
export const MAX_NOTE = 100_000;
export const MAX_URL = 32_768;

/** URL schemes we accept from imports. Everything else (javascript:, data:, vbscript:, blob: ...) is dropped. */
export const ALLOWED_SCHEMES = new Set(['http', 'https', 'ftp', 'file', 'chrome', 'chrome-extension', 'about', 'edge', 'brave']);
const NEEDS_HOST = new Set(['http', 'https', 'ftp']);

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** Returns a trimmed, safe URL or null. */
export function cleanUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const url = raw.replace(CONTROL, '').trim();
  if (!url || url.length > MAX_URL || /\s/.test(url)) return null;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (!ALLOWED_SCHEMES.has(scheme)) return null;
  if (NEEDS_HOST.has(scheme)) {
    try {
      if (!new URL(url).hostname) return null;
    } catch {
      return null;
    }
  }
  return url;
}

/** Single-line text, control characters removed, capped. Non-strings become ''. */
export function cleanText(raw: unknown, max = MAX_TITLE): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(CONTROL, '').trim().slice(0, max);
}

/** Multi-line text (notes): keeps newlines, removes other control characters, capped. */
export function cleanNote(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n?/g, '\n').replace(CONTROL, '').trimEnd().slice(0, MAX_NOTE);
}

/** Accepts epoch milliseconds, epoch seconds or a date string; returns ms or undefined. */
export function cleanTime(raw: unknown): number | undefined {
  let n: number | undefined;
  if (typeof raw === 'number' && Number.isFinite(raw)) n = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    const num = Number(raw);
    n = Number.isFinite(num) ? num : Date.parse(raw);
  }
  if (n === undefined || !Number.isFinite(n) || n <= 0) return undefined;
  if (n < 1e11) n *= 1000; // seconds
  if (n > 8.64e15) return undefined;
  return Math.round(n);
}

export function cleanColor(raw: unknown): string | undefined {
  return typeof raw === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.trim()) ? raw.trim() : undefined;
}

export function cleanNativeGroup(raw: unknown): NativeGroupInfo | undefined {
  if (!isObj(raw) || typeof raw.key !== 'string') return undefined;
  const color = TAB_GROUP_COLORS.includes(raw.color as TabGroupColor) ? (raw.color as TabGroupColor) : 'grey';
  return { key: raw.key.slice(0, 200), title: cleanText(raw.title), color };
}

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** First string-valued property among keys. */
export function pick(o: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const k of keys) if (typeof o[k] === 'string' && (o[k] as string).trim()) return o[k] as string;
  return undefined;
}

/** Builds an ImportedTab from loose input, or null (and the caller counts it as skipped). */
export function makeTab(rawUrl: unknown, rawTitle: unknown, extra: Partial<ImportedTab> = {}): ImportedTab | null {
  const url = cleanUrl(rawUrl);
  if (!url) return null;
  const title = cleanText(rawTitle) || url.slice(0, MAX_TITLE);
  return { url, title, ...extra };
}

/** Sequential temporary ids for one import. */
export function tempIds(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

// ---------------- Export helpers ----------------

const pad = (n: number) => String(n).padStart(2, '0');

/** Locale-independent local date "2026-09-26 10:30", used where a group has no title. */
export function formatStamp(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const groupLabel = (g: Group): string => g.title.trim() || formatStamp(g.createdAt);

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** True if the URL has a safe scheme for an href (stored URLs may contain unencoded spaces; that is fine in HTML). */
export const isLinkable = (url: string): boolean => cleanUrl(url.trim().replace(/\s/g, '%20')) !== null;
