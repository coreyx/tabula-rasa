/** Sorting views and date labels. Sorting never mutates its input or the stored manual order. */
import { domainOf, type Group, type SavedTab } from './model';
import { foldText } from './search';
import type { GroupSort, TabSort } from './settings';

export type { GroupSort, TabSort };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Sorts by precomputed keys, keeping the input order for ties (Array#sort is stable). */
function sortByKey<T, K>(items: T[], key: (t: T) => K, cmp: (a: K, b: K) => number): T[] {
  const keyed = items.map((item, i) => ({ item, k: key(item), i }));
  keyed.sort((a, b) => cmp(a.k, b.k) || a.i - b.i);
  return keyed.map((x) => x.item);
}

const newestFirst = (a: Group, b: Group) => b.createdAt - a.createdAt;

export function sortGroups(groups: Group[], sort: GroupSort): Group[] {
  switch (sort) {
    case 'newest':
      return [...groups].sort((a, b) => newestFirst(a, b) || a.order - b.order);
    case 'oldest':
      return [...groups].sort((a, b) => a.createdAt - b.createdAt || a.order - b.order);
    case 'title':
      return sortByKey(
        groups,
        (g) => ({ t: foldText(g.title.trim()), g }),
        (a, b) => {
          // Untitled groups go last.
          if (!a.t !== !b.t) return a.t ? -1 : 1;
          return collator.compare(a.t, b.t) || newestFirst(a.g, b.g);
        },
      );
    case 'count':
      return [...groups].sort((a, b) => b.tabs.length - a.tabs.length || newestFirst(a, b));
    case 'manual':
    default:
      return [...groups].sort((a, b) => a.order - b.order || newestFirst(a, b));
  }
}

const tabTitle = (t: SavedTab) => foldText((t.title || t.url).trim());

export function sortTabs(tabs: SavedTab[], sort: TabSort): SavedTab[] {
  switch (sort) {
    case 'title':
      return sortByKey(tabs, tabTitle, (a, b) => collator.compare(a, b));
    case 'domain':
      return sortByKey(
        tabs,
        (t) => ({ d: domainOf(t.url) || t.url.toLowerCase(), t: tabTitle(t) }),
        (a, b) => collator.compare(a.d, b.d) || collator.compare(a.t, b.t),
      );
    case 'manual':
    default:
      return [...tabs];
  }
}

export interface DateLabels {
  today: string;
  yesterday: string;
}

// toLocale*String builds a new formatter on every call, which shows up when a thousand group cards render; reuse them.
const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(locale: string | undefined, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = (locale ?? '') + JSON.stringify(opts);
  let f = formatters.get(key);
  if (!f) formatters.set(key, (f = new Intl.DateTimeFormat(locale, opts)));
  return f;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * "Today, 10:30", "Yesterday, 10:30", "Sep 26, 10:30", or "Sep 26, 2025, 10:30" outside the current year.
 * The time follows the locale's clock (12- or 24-hour). `labels` lets the UI pass translated words.
 */
export function formatGroupDate(
  ts: number,
  now: number = Date.now(),
  locale?: string,
  labels: DateLabels = { today: 'Today', yesterday: 'Yesterday' },
): string {
  const d = new Date(ts);
  const n = new Date(now);
  const time = fmt(locale, { hour: 'numeric', minute: '2-digit' }).format(d);
  const today = startOfDay(n);
  const day = startOfDay(d);
  if (day === today) return `${labels.today}, ${time}`;
  // Compare calendar days, not 24h spans, so DST changes do not matter.
  const y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).getTime();
  if (day === y) return `${labels.yesterday}, ${time}`;
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== n.getFullYear()) opts.year = 'numeric';
  return `${fmt(locale, opts).format(d)}, ${time}`;
}
