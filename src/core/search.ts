/**
 * Search: query parsing, group/tab matching, highlighting and flat tab search (omnibox, command palette).
 *
 * Syntax (all case- and accent-insensitive):
 *   react hooks        free terms, all must match (AND); a term matches group title/note or tab title/URL
 *                      (the domain is part of the URL, so it is covered too)
 *   "two words"        phrase
 *   a|b                either alternative (works inside any term or operator: `#work|home`, `is:starred|locked`)
 *   -term              negation (also `-#folder`, `-@tag`, `-is:starred`)
 *   #folder            folder name or any ancestor folder name starts with it (`#"two words"` allowed)
 *   @tag               a tag name starts with it
 *   is:starred         starred group, or the starred tabs of any group
 *   is:locked          locked group
 *   is:pinned          pinned tabs
 *
 * Matching works on "tab selections": for one group an atom yields ALL tabs (the group itself matched), NONE, or a
 * set of tab ids. Terms combine by intersection, alternatives by union, negation by complement. This keeps
 * group-level hits (title, note, filters) and tab-level hits composable without special cases.
 */
import { type Group, type Id, type LibraryState, type SavedTab } from './model';

// ---------------- Folding ----------------

// Plain ASCII needs no accent folding; the range starts at NUL on purpose.
// eslint-disable-next-line no-control-regex
const ASCII = /^[\x00-\x7f]*$/;
const MARKS = /\p{Mn}/gu;

/** Lowercases and strips accents (NFD, then removes non-spacing combining marks). */
export function foldText(s: string): string {
  if (ASCII.test(s)) return s.toLowerCase();
  return s.normalize('NFD').replace(MARKS, '').toLowerCase();
}

/** Folds `s` and returns, for every UTF-16 unit of the folded string, the index of its source unit in `s`. */
function foldWithMap(s: string): { folded: string; map: number[]; ends: number[] } {
  let folded = '';
  const map: number[] = [];
  const ends: number[] = [];
  let i = 0;
  for (const ch of s) {
    const f = foldText(ch);
    // A stripped combining mark belongs to the character before it.
    if (!f && ends.length) ends[ends.length - 1] = i + ch.length;
    for (let k = 0; k < f.length; k++) {
      map.push(i);
      ends.push(i + ch.length);
    }
    folded += f;
    i += ch.length;
  }
  return { folded, map, ends };
}

// ---------------- Parsing ----------------

export type TermKind = 'text' | 'folder' | 'tag' | 'is';
export type IsFlag = 'starred' | 'locked' | 'pinned';
const IS_FLAGS: readonly string[] = ['starred', 'locked', 'pinned'];

export interface QueryTerm {
  kind: TermKind;
  /** Folded alternatives; the term matches if any alternative does. For kind 'is' these are IsFlag values. */
  alts: string[];
  negated: boolean;
  /** True if the value was (partly) quoted. */
  phrase: boolean;
}

export interface Query {
  raw: string;
  terms: QueryTerm[];
  /** True when there is nothing to filter by: everything matches. */
  isEmpty: boolean;
}

/** Splits a token value on unquoted `|`, removing quotes. Returns alternatives and whether quotes were used. */
function splitAlts(value: string): { alts: string[]; phrase: boolean } {
  const alts: string[] = [];
  let cur = '';
  let quoted = false;
  let phrase = false;
  for (const ch of value) {
    if (ch === '"') {
      quoted = !quoted;
      phrase = true;
    } else if (ch === '|' && !quoted) {
      alts.push(cur);
      cur = '';
    } else cur += ch;
  }
  alts.push(cur);
  return { alts: alts.map((a) => foldText(a.trim())).filter(Boolean), phrase };
}

/** Splits the raw query into tokens on whitespace outside quotes. */
function tokenize(q: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of q) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && /\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export function parseQuery(q: string): Query {
  const terms: QueryTerm[] = [];
  for (let token of tokenize(q)) {
    let negated = false;
    if (token.length > 1 && token[0] === '-') {
      negated = true;
      token = token.slice(1);
    }
    let kind: TermKind = 'text';
    let value = token;
    if (token[0] === '#') {
      kind = 'folder';
      value = token.slice(1);
    } else if (token[0] === '@') {
      kind = 'tag';
      value = token.slice(1);
    } else if (/^is:/i.test(token)) {
      const { alts } = splitAlts(token.slice(3));
      if (alts.length && alts.every((a) => IS_FLAGS.includes(a))) {
        terms.push({ kind: 'is', alts, negated, phrase: false });
        continue;
      }
      // Unknown flag: treat the whole token as text.
    }
    const { alts, phrase } = splitAlts(value);
    if (!alts.length) continue;
    terms.push({ kind, alts, negated, phrase });
  }
  return { raw: q, terms, isEmpty: terms.length === 0 };
}

const toQuery = (q: Query | string): Query => (typeof q === 'string' ? parseQuery(q) : q);

// ---------------- Precomputed folded data ----------------

interface FoldedGroup {
  /** Folded title + "\n" + note. */
  text: string;
  /** Folded "title\nurl" per tab, parallel to group.tabs. */
  tabs: string[];
}

interface FoldedLibrary {
  /** Folded names of a folder and all its ancestors. */
  folderPaths: Map<Id, string[]>;
  tagNames: Map<Id, string>;
}

// States and groups are immutable (ops always create new objects), so caching by identity is safe.
const groupCache = new WeakMap<Group, FoldedGroup>();
const libraryCache = new WeakMap<LibraryState, FoldedLibrary>();

const foldTab = (t: SavedTab) => foldText(t.title + '\n' + t.url);

function foldedGroup(g: Group): FoldedGroup {
  let f = groupCache.get(g);
  if (!f) {
    f = { text: foldText(g.note ? g.title + '\n' + g.note : g.title), tabs: g.tabs.map(foldTab) };
    groupCache.set(g, f);
  }
  return f;
}

function foldedLibrary(state: LibraryState): FoldedLibrary {
  let f = libraryCache.get(state);
  if (f) return f;
  const folderPaths = new Map<Id, string[]>();
  const pathOf = (id: Id, seen: Set<Id>): string[] => {
    const cached = folderPaths.get(id);
    if (cached) return cached;
    const folder = state.folders[id];
    if (!folder || seen.has(id)) return [];
    seen.add(id);
    const path = [...(folder.parentId ? pathOf(folder.parentId, seen) : []), foldText(folder.name)];
    folderPaths.set(id, path);
    return path;
  };
  for (const id of Object.keys(state.folders)) pathOf(id, new Set());
  const tagNames = new Map<Id, string>();
  for (const t of Object.values(state.tags)) tagNames.set(t.id, foldText(t.name));
  f = { folderPaths, tagNames };
  libraryCache.set(state, f);
  return f;
}

// ---------------- Matching ----------------

/** 'all' = every tab (group-level hit), 'none' = no match, or the matching tab ids. */
type Sel = 'all' | 'none' | Set<Id>;

function intersect(a: Sel, b: Sel): Sel {
  if (a === 'none' || b === 'none') return 'none';
  if (a === 'all') return b;
  if (b === 'all') return a;
  const out = new Set<Id>();
  for (const id of a) if (b.has(id)) out.add(id);
  return out.size ? out : 'none';
}

function union(a: Sel, b: Sel): Sel {
  if (a === 'all' || b === 'all') return 'all';
  if (a === 'none') return b;
  if (b === 'none') return a;
  return new Set([...a, ...b]);
}

function complement(sel: Sel, group: Group): Sel {
  if (sel === 'all') return 'none';
  if (sel === 'none') return 'all';
  const out = new Set<Id>();
  for (const t of group.tabs) if (!sel.has(t.id)) out.add(t.id);
  return out.size ? out : 'none';
}

function tabsWhere(group: Group, pred: (t: SavedTab, i: number) => boolean): Sel {
  const out = new Set<Id>();
  group.tabs.forEach((t, i) => {
    if (pred(t, i)) out.add(t.id);
  });
  return out.size ? out : 'none';
}

function evalAlt(term: QueryTerm, alt: string, group: Group, fg: FoldedGroup, lib: FoldedLibrary): Sel {
  switch (term.kind) {
    case 'text':
      if (fg.text.includes(alt)) return 'all';
      return tabsWhere(group, (_t, i) => fg.tabs[i].includes(alt));
    case 'folder': {
      const path = group.folderId ? lib.folderPaths.get(group.folderId) : undefined;
      return path?.some((name) => name.startsWith(alt)) ? 'all' : 'none';
    }
    case 'tag':
      return group.tagIds.some((id) => lib.tagNames.get(id)?.startsWith(alt)) ? 'all' : 'none';
    case 'is':
      if (alt === 'locked') return group.locked ? 'all' : 'none';
      if (alt === 'starred') return group.starred ? 'all' : tabsWhere(group, (t) => !!t.starred);
      return tabsWhere(group, (t) => !!t.pinned);
  }
}

export interface MatchContext {
  state: LibraryState;
}

export interface GroupMatch {
  matches: boolean;
  /** Tabs to show; null means all of them (the group itself matched, or nothing narrowed it). */
  tabIds: Set<Id> | null;
  /** True if a free term matched the group's title or note. */
  groupHit: boolean;
}

export function matchGroup(group: Group, query: Query | string, ctx: MatchContext): GroupMatch {
  const q = toQuery(query);
  if (q.isEmpty) return { matches: true, tabIds: null, groupHit: false };
  const fg = foldedGroup(group);
  const lib = foldedLibrary(ctx.state);
  let sel: Sel = 'all';
  let groupHit = false;
  for (const term of q.terms) {
    let s: Sel = 'none';
    for (const alt of term.alts) {
      const r = evalAlt(term, alt, group, fg, lib);
      if (r === 'all' && term.kind === 'text' && !term.negated) groupHit = true;
      s = union(s, r);
      if (s === 'all') break;
    }
    if (term.negated) s = complement(s, group);
    sel = intersect(sel, s);
    if (sel === 'none') return { matches: false, tabIds: null, groupHit: false };
  }
  return { matches: true, tabIds: sel === 'all' ? null : sel, groupHit };
}

// ---------------- Highlighting ----------------

/** Ranges [start, end) in `text` (original indices) where positive free terms match, merged and sorted. */
export function highlightRanges(text: string, query: Query | string): Array<[number, number]> {
  const q = toQuery(query);
  const alts = q.terms.filter((t) => t.kind === 'text' && !t.negated).flatMap((t) => t.alts);
  if (!alts.length || !text) return [];
  const { folded, map, ends } = foldWithMap(text);
  const raw: Array<[number, number]> = [];
  for (const alt of alts) {
    let from = 0;
    for (;;) {
      const at = folded.indexOf(alt, from);
      if (at < 0) break;
      raw.push([map[at], ends[at + alt.length - 1]]);
      from = at + 1;
    }
  }
  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [];
  for (const r of raw) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

// ---------------- Library-level search ----------------

export interface LibraryHit {
  group: Group;
  tabIds: Set<Id> | null;
}

export interface LibrarySearchResult {
  groups: LibraryHit[];
  /** Number of tabs shown across matching groups. */
  tabCount: number;
}

/** Filters all groups (in storage order; callers sort). */
export function searchLibrary(state: LibraryState, query: Query | string): LibrarySearchResult {
  const q = toQuery(query);
  const ctx = { state };
  const groups: LibraryHit[] = [];
  let tabCount = 0;
  for (const group of Object.values(state.groups)) {
    const m = matchGroup(group, q, ctx);
    if (!m.matches) continue;
    groups.push({ group, tabIds: m.tabIds });
    tabCount += m.tabIds ? m.tabIds.size : group.tabs.length;
  }
  return { groups, tabCount };
}

export interface TabHit {
  tab: SavedTab;
  group: Group;
}

/**
 * Flat, ranked tab search for the omnibox and the command palette. Per free term a tab scores 0 if its title starts
 * with the term, 1 if the title contains it, 2 if the URL/domain does, 3 if only the group matched; lower total wins,
 * then newer groups, then position. An empty query returns nothing.
 */
export function searchTabs(state: LibraryState, text: string, limit = 20): TabHit[] {
  const q = parseQuery(text);
  if (q.isEmpty || limit <= 0) return [];
  const textTerms = q.terms.filter((t) => t.kind === 'text' && !t.negated);
  const scored: Array<{ hit: TabHit; score: number; created: number; index: number }> = [];
  for (const { group, tabIds } of searchLibrary(state, q).groups) {
    group.tabs.forEach((tab, index) => {
      if (tabIds && !tabIds.has(tab.id)) return;
      let score = 0;
      if (textTerms.length) {
        const title = foldText(tab.title);
        const url = foldText(tab.url);
        for (const term of textTerms) {
          let best = 3;
          for (const alt of term.alts) {
            if (title.startsWith(alt)) best = 0;
            else if (title.includes(alt)) best = Math.min(best, 1);
            else if (url.includes(alt)) best = Math.min(best, 2);
          }
          score += best;
        }
      }
      scored.push({ hit: { tab, group }, score, created: group.createdAt, index });
    });
  }
  scored.sort((a, b) => a.score - b.score || b.created - a.created || a.index - b.index);
  return scored.slice(0, limit).map((s) => s.hit);
}
