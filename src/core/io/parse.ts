/** Format detection and the single import entry point. */
import { detectTextFormat, parsePipeText, parseUrlList } from './import-text';
import {
  isSessionBuddy,
  isTabSessionManager,
  isTabulaRasa,
  isReferenceExport,
  isToby,
  parseSessionBuddy,
  parseTabSessionManager,
  parseTabulaRasa,
  parseReferenceExport,
  parseToby,
} from './import-json';
import { isObj, type ImportFormat, type ImportResult } from './types';

function tryJson(input: string): { ok: true; value: unknown } | { ok: false } {
  const t = input.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(t) };
  } catch {
    return { ok: false };
  }
}

const strip = (s: string) => s.replace(/^\uFEFF/, '');

function detectJson(json: unknown): ImportFormat | null {
  if (isTabulaRasa(json)) return 'tabula-rasa';
  if (isTabSessionManager(json)) return 'tab-session-manager';
  if (isSessionBuddy(json)) return 'session-buddy';
  if (isToby(json)) return 'toby';
  if (isReferenceExport(json)) return 'reference';
  return null;
}

/** Guesses the format of an import file's text, or null if it is not one we understand. */
export function detectFormat(input: string): ImportFormat | null {
  if (typeof input !== 'string') return null;
  const text = strip(input);
  const json = tryJson(text);
  if (json.ok) return detectJson(json.value);
  return detectTextFormat(text);
}

const SUPPORTED = 'Tabula Rasa JSON, TheTab JSON export, OneTab text, Session Buddy, Tab Session Manager, Toby, or a list of URLs';

/** Parses any supported import. Throws an Error with a user-facing message when nothing usable is found. */
export function parseImport(input: string): ImportResult {
  if (typeof input !== 'string' || !input.trim()) throw new Error('The file is empty.');
  const text = strip(input);
  const json = tryJson(text);
  let result: ImportResult;
  if (json.ok) {
    const format = detectJson(json.value);
    if (!format) throw new Error(`This JSON file is not a format Tabula Rasa can import. Supported: ${SUPPORTED}.`);
    const v = json.value;
    if (format === 'tabula-rasa') result = parseTabulaRasa(v as Record<string, unknown>);
    else if (format === 'tab-session-manager') result = parseTabSessionManager(v);
    else if (format === 'session-buddy') result = parseSessionBuddy(v as Record<string, unknown>);
    else if (format === 'toby') result = parseToby(v as Record<string, unknown>);
    else result = parseReferenceExport(isObj(v) || Array.isArray(v) ? v : {});
  } else {
    const format = detectTextFormat(text);
    if (!format) {
      const hint = /^\s*[[{]/.test(text) ? 'The file looks like JSON but could not be read; it may be damaged.' : `No links found. Supported: ${SUPPORTED}.`;
      throw new Error(hint);
    }
    result = format === 'pipe' ? parsePipeText(text) : parseUrlList(text);
  }
  if (!result.groups.length && !result.folders.length) {
    const why = result.skipped ? ` (${result.skipped} invalid or unsupported ${result.skipped === 1 ? 'entry was' : 'entries were'} skipped)` : '';
    throw new Error(`No tabs found to import${why}.`);
  }
  return result;
}
