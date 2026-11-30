/** Auto-sort rules: file newly saved tabs into folders. Stored under chrome.storage.local key "rules". */
import { domainOf, type Id, type SavedTab } from './model';

export const RULES_KEY = 'rules';

export type RuleMatch = 'domain' | 'url' | 'title' | 'regex';

export interface AutoSortRule {
  id: Id;
  match: RuleMatch;
  /** Domain ("github.com", also matches subdomains), substring (case-insensitive), or regex source (tested against URL and title). */
  pattern: string;
  folderId: Id;
  tagId?: Id;
  enabled: boolean;
}

export function isValidRule(v: unknown): v is AutoSortRule {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    ['domain', 'url', 'title', 'regex'].includes(r.match as string) &&
    typeof r.pattern === 'string' &&
    typeof r.folderId === 'string' &&
    typeof r.enabled === 'boolean'
  );
}

const regexCache = new Map<string, RegExp | null>();
function compile(src: string): RegExp | null {
  if (!regexCache.has(src)) {
    try {
      regexCache.set(src, new RegExp(src, 'i'));
    } catch {
      regexCache.set(src, null);
    }
  }
  return regexCache.get(src) ?? null;
}

export function ruleMatches(rule: AutoSortRule, tab: Pick<SavedTab, 'url' | 'title'>): boolean {
  if (!rule.enabled || !rule.pattern.trim()) return false;
  const p = rule.pattern.trim().toLowerCase();
  switch (rule.match) {
    case 'domain': {
      const host = domainOf(tab.url).toLowerCase();
      const want = p.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      return host === want || host.endsWith('.' + want);
    }
    case 'url':
      return tab.url.toLowerCase().includes(p);
    case 'title':
      return tab.title.toLowerCase().includes(p);
    case 'regex': {
      const re = compile(rule.pattern);
      return !!re && (re.test(tab.url) || re.test(tab.title));
    }
  }
}

/** First matching rule for a tab, ignoring rules whose folder no longer exists. */
export function firstMatch(rules: AutoSortRule[], tab: Pick<SavedTab, 'url' | 'title'>, folderExists: (id: Id) => boolean) {
  return rules.find((r) => folderExists(r.folderId) && ruleMatches(r, tab));
}

export interface RuleBucket<T> {
  folderId: Id | null;
  tagId?: Id;
  tabs: T[];
}

/**
 * Splits tabs into one bucket per destination (first match wins). Tabs matching no rule go to `defaultFolderId`.
 * Bucket order follows the first tab of each bucket so results are stable.
 */
export function bucketByRules<T extends Pick<SavedTab, 'url' | 'title'>>(
  tabs: T[],
  rules: AutoSortRule[],
  folderExists: (id: Id) => boolean,
  defaultFolderId: Id | null = null,
): RuleBucket<T>[] {
  const buckets = new Map<string, RuleBucket<T>>();
  for (const tab of tabs) {
    const r = firstMatch(rules, tab, folderExists);
    const key = r ? `${r.folderId}|${r.tagId ?? ''}` : 'default';
    let b = buckets.get(key);
    if (!b) {
      b = r ? { folderId: r.folderId, tagId: r.tagId, tabs: [] } : { folderId: defaultFolderId, tabs: [] };
      buckets.set(key, b);
    }
    b.tabs.push(tab);
  }
  return [...buckets.values()];
}

export async function loadRules(storage: chrome.storage.StorageArea = chrome.storage.local): Promise<AutoSortRule[]> {
  const raw = await storage.get(RULES_KEY);
  const v = raw[RULES_KEY];
  return Array.isArray(v) ? v.filter(isValidRule) : [];
}

export async function saveRules(rules: AutoSortRule[], storage: chrome.storage.StorageArea = chrome.storage.local) {
  await storage.set({ [RULES_KEY]: rules.filter(isValidRule) });
}
