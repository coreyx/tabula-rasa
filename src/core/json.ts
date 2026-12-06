/** JSON helpers shared by the service worker and the pages. */

/**
 * JSON for a value with every object's keys in sorted order. Chrome's storage keeps objects as its own dictionaries,
 * which hand their keys back sorted rather than in the order they were written, so comparing what was written with
 * what reads back has to ignore key order or every change would look like a failed write.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}
