/**
 * Activity counters and statistics (REQ-21). Counters are kept per local calendar day under
 * chrome.storage.local key "activity".
 */
import { domainOf, type LibraryState } from './model';

export const ACTIVITY_KEY = 'activity';
/** Days of per-day counters kept. */
export const ACTIVITY_KEEP_DAYS = 400;
/** Estimated memory one open tab uses; the stats page labels the result as an estimate. */
export const MB_PER_TAB = 50;

export type ActivityKind = 'saved' | 'restored' | 'closed';

export interface DayActivity {
  saved: number;
  restored: number;
  closed: number;
}

export interface Activity {
  days: Record<string, DayActivity>;
  firstUse: number;
  /** All-time totals, so levels and achievements survive pruning of old days. */
  allTime?: DayActivity;
}

const zero = (): DayActivity => ({ saved: 0, restored: 0, closed: 0 });

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar date as YYYY-MM-DD. */
export function dateKey(d: Date | number): string {
  const x = typeof d === 'number' ? new Date(d) : d;
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** Local midnight of the day containing `t`, shifted by `days` calendar days (DST-safe). */
function dayStart(t: number, days = 0): Date {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

function parseKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

export function emptyActivity(now = Date.now()): Activity {
  return { days: {}, firstUse: now, allTime: zero() };
}

function normalizeActivity(v: unknown, now: number): Activity {
  if (!v || typeof v !== 'object') return emptyActivity(now);
  const r = v as Partial<Activity>;
  const days: Record<string, DayActivity> = {};
  if (r.days && typeof r.days === 'object') {
    for (const [k, d] of Object.entries(r.days)) {
      if (!parseKey(k) || !d || typeof d !== 'object') continue;
      days[k] = { saved: +d.saved || 0, restored: +d.restored || 0, closed: +d.closed || 0 };
    }
  }
  let allTime = r.allTime;
  if (!allTime || typeof allTime !== 'object') {
    allTime = zero();
    for (const d of Object.values(days)) {
      allTime.saved += d.saved;
      allTime.restored += d.restored;
      allTime.closed += d.closed;
    }
  }
  return { days, firstUse: typeof r.firstUse === 'number' ? r.firstUse : now, allTime: { ...zero(), ...allTime } };
}

export async function loadActivity(storage: chrome.storage.StorageArea = chrome.storage.local, now = Date.now()): Promise<Activity> {
  const raw = await storage.get(ACTIVITY_KEY);
  return normalizeActivity(raw[ACTIVITY_KEY], now);
}

let queue: Promise<unknown> = Promise.resolve();

/** Adds `count` to today's counter for `kind` (local date) and prunes days older than 400 days. */
export function recordActivity(
  kind: ActivityKind,
  count: number,
  now: number = Date.now(),
  storage: chrome.storage.StorageArea = chrome.storage.local,
): Promise<Activity> {
  const run = queue.then(async () => {
    const a = await loadActivity(storage, now);
    if (count > 0) {
      const key = dateKey(now);
      const day = (a.days[key] ??= zero());
      day[kind] += count;
      a.allTime![kind] += count;
    }
    const cutoff = dateKey(dayStart(now, -ACTIVITY_KEEP_DAYS));
    for (const k of Object.keys(a.days)) if (k < cutoff) delete a.days[k];
    await storage.set({ [ACTIVITY_KEY]: a });
    return a;
  });
  queue = run.catch(() => undefined);
  return run;
}

// ---------------- Stats ----------------

export interface SeriesPoint extends DayActivity {
  date: string;
}

export interface WeekGridCell {
  date: string;
  /** Tabs saved that day; null for days after today. */
  count: number | null;
}

export interface Level {
  level: number;
  title: string;
  /** Total tabs saved. */
  current: number;
  /** Saved-tab total that reaches the current level. */
  floor: number;
  /** Saved-tab total for the next level, or null at the top level. */
  nextAt: number | null;
  /** 0..1 progress toward the next level. */
  progress: number;
}

export interface Achievement {
  id: string;
  title: string;
  description: string;
  unlocked: boolean;
}

export interface Stats {
  totals: {
    groups: number;
    tabs: number;
    folders: number;
    /** Starred groups plus starred tabs. */
    starred: number;
    starredGroups: number;
    starredTabs: number;
    locked: number;
    savedAllTime: number;
    restoredAllTime: number;
  };
  /** Last 30 days, oldest first, ending today. */
  last30Days: SeriesPoint[];
  /** weekGrid[dayOfWeek][week]: dayOfWeek 0 = Monday ... 6 = Sunday; week 0 = three weeks ago ... 3 = this week. */
  weekGrid: WeekGridCell[][];
  weekGridMax: number;
  topDomains: { domain: string; count: number }[];
  /** Estimate: tabs saved over time x 50 MB. */
  memorySaved: { megabytes: number; estimate: true; label: string };
  streak: { current: number; longest: number };
  level: Level;
  achievements: Achievement[];
}

export const LEVELS: { at: number; title: string }[] = [
  { at: 0, title: 'Newcomer' },
  { at: 10, title: 'Tab Tamer' },
  { at: 50, title: 'Tidy Browser' },
  { at: 100, title: 'Tab Collector' },
  { at: 250, title: 'Organizer' },
  { at: 500, title: 'Curator' },
  { at: 1000, title: 'Archivist' },
  { at: 2500, title: 'Librarian' },
  { at: 5000, title: 'Tab Master' },
  { at: 10000, title: 'Legend' },
];

export function levelFor(saved: number): Level {
  let i = 0;
  while (i + 1 < LEVELS.length && saved >= LEVELS[i + 1].at) i++;
  const floor = LEVELS[i].at;
  const nextAt = i + 1 < LEVELS.length ? LEVELS[i + 1].at : null;
  const progress = nextAt === null ? 1 : (saved - floor) / (nextAt - floor);
  return { level: i + 1, title: LEVELS[i].title, current: saved, floor, nextAt, progress };
}

function streaks(activity: Activity, now: number): { current: number; longest: number } {
  const active = (k: string) => (activity.days[k]?.saved ?? 0) > 0;
  // Current: consecutive days ending today, or ending yesterday if nothing was saved yet today.
  let current = 0;
  let offset = active(dateKey(now)) ? 0 : -1;
  while (active(dateKey(dayStart(now, offset)))) {
    current++;
    offset--;
  }
  // Longest: scan the recorded days in date order.
  let longest = 0;
  let run = 0;
  let prev: Date | null = null;
  const keys = Object.keys(activity.days).filter(active).sort();
  for (const k of keys) {
    const d = parseKey(k)!;
    const consecutive = prev && dateKey(new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + 1)) === k;
    run = consecutive ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  return { current, longest: Math.max(longest, current) };
}

export function computeStats(state: LibraryState, activity: Activity, now: number = Date.now()): Stats {
  const groups = Object.values(state.groups);
  let tabs = 0;
  let starredTabs = 0;
  const domains = new Map<string, number>();
  for (const g of groups) {
    for (const t of g.tabs) {
      tabs++;
      if (t.starred) starredTabs++;
      const d = domainOf(t.url);
      if (d) domains.set(d, (domains.get(d) ?? 0) + 1);
    }
  }
  const starredGroups = groups.filter((g) => g.starred).length;
  const a = normalizeActivity(activity, now);
  const savedAllTime = a.allTime!.saved;
  const restoredAllTime = a.allTime!.restored;

  const last30Days: SeriesPoint[] = [];
  for (let i = 29; i >= 0; i--) {
    const date = dateKey(dayStart(now, -i));
    last30Days.push({ date, ...zero(), ...a.days[date] });
  }

  // 7 x 4 grid of the last four calendar weeks (Monday first).
  const today = dayStart(now);
  const dow = (today.getDay() + 6) % 7; // 0 = Monday
  const weekGrid: WeekGridCell[][] = [];
  let weekGridMax = 0;
  for (let r = 0; r < 7; r++) {
    const row: WeekGridCell[] = [];
    for (let w = 0; w < 4; w++) {
      const offset = -dow - (3 - w) * 7 + r;
      const date = dateKey(dayStart(now, offset));
      const count = offset > 0 ? null : (a.days[date]?.saved ?? 0);
      if (count) weekGridMax = Math.max(weekGridMax, count);
      row.push({ date, count });
    }
    weekGrid.push(row);
  }

  const topDomains = [...domains.entries()]
    .map(([domain, count]) => ({ domain, count }))
    .sort((x, y) => y.count - x.count || x.domain.localeCompare(y.domain))
    .slice(0, 10);

  const streak = streaks(a, now);
  const folders = Object.keys(state.folders).length;
  const unfiled = groups.filter((g) => g.folderId === null).length;

  const achievements: Achievement[] = [
    { id: 'first-save', title: 'First save', description: 'Save your first tab.', unlocked: savedAllTime >= 1 || tabs > 0 },
    { id: 'saved-100', title: 'Hundred club', description: 'Save 100 tabs.', unlocked: savedAllTime >= 100 },
    { id: 'saved-1000', title: 'Thousand tabs', description: 'Save 1,000 tabs.', unlocked: savedAllTime >= 1000 },
    { id: 'folders-10', title: 'Architect', description: 'Create 10 folders.', unlocked: folders >= 10 },
    { id: 'streak-7', title: 'On a roll', description: 'Save tabs 7 days in a row.', unlocked: streak.longest >= 7 },
    { id: 'first-restore', title: 'Welcome back', description: 'Restore tabs for the first time.', unlocked: restoredAllTime >= 1 },
    {
      id: 'inbox-zero',
      title: 'Inbox zero',
      description: 'Have saved groups and file every one of them into a folder.',
      unlocked: groups.length > 0 && unfiled === 0,
    },
  ];

  return {
    totals: {
      groups: groups.length,
      tabs,
      folders,
      starred: starredGroups + starredTabs,
      starredGroups,
      starredTabs,
      locked: groups.filter((g) => g.locked).length,
      savedAllTime,
      restoredAllTime,
    },
    last30Days,
    weekGrid,
    weekGridMax,
    topDomains,
    memorySaved: { megabytes: savedAllTime * MB_PER_TAB, estimate: true, label: 'Estimated memory saved' },
    streak,
    level: levelFor(savedAllTime),
    achievements,
  };
}

