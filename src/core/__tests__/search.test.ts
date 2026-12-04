import { describe, expect, it } from 'vitest';
import { emptyState, type Group, type LibraryState, type SavedTab } from '../model';
import { createFolder, createGroup, createTag, setGroupFlag, setGroupNote, setGroupTags } from '../ops';
import { foldText, highlightRanges, matchGroup, parseQuery, searchLibrary, searchTabs } from '../search';

let n = 0;
const t = (url: string, title: string, extra: Partial<SavedTab> = {}): SavedTab => ({
  id: `t${++n}`,
  url,
  title,
  ...extra,
});

/**
 * Folders: Work > Clients > Big Corp, Home. Tags: Work (default), Read Later (custom).
 * Groups: react (Work), cafe (Big Corp, starred group, tagged), misc (unfiled, one starred + one pinned tab),
 * locked (Home, locked, note), empty (no tabs).
 */
function lib(): LibraryState {
  let s = emptyState();
  s = createFolder(s, { id: 'work', name: 'Work' });
  s = createFolder(s, { id: 'clients', name: 'Clients', parentId: 'work' });
  s = createFolder(s, { id: 'big', name: 'Big Corp', parentId: 'clients' });
  s = createFolder(s, { id: 'home', name: 'Hôme' });
  s = createTag(s, { id: 'later', name: 'Read Later', color: '#000' });
  s = createGroup(s, {
    id: 'react',
    title: 'Frontend',
    folderId: 'work',
    createdAt: 100,
    tabs: [
      t('https://react.dev/learn', 'Quick Start – React'),
      t('https://vitejs.dev/', 'Vite'),
      t('https://github.com/facebook/react', 'facebook/react'),
    ],
  });
  s = createGroup(s, {
    id: 'cafe',
    title: 'Café ideas',
    folderId: 'big',
    createdAt: 200,
    tabs: [t('https://example.com/menu', 'Crème brûlée recipe'), t('https://maps.example.com/', 'Map')],
  });
  s = setGroupFlag(s, ['cafe'], 'starred', true);
  s = setGroupTags(s, 'cafe', ['tag-work', 'later']);
  s = createGroup(s, {
    id: 'misc',
    title: 'Misc',
    createdAt: 300,
    tabs: [
      t('https://news.ycombinator.com/', 'Hacker News', { starred: true }),
      t('https://mail.example.com/', 'Mail', { pinned: true }),
      t('https://www.youtube.com/watch?v=1', 'Video'),
    ],
  });
  s = createGroup(s, {
    id: 'locked',
    title: 'Keep',
    folderId: 'home',
    createdAt: 400,
    tabs: [t('https://docs.example.com/', 'Docs')],
  });
  s = setGroupFlag(s, ['locked'], 'locked', true);
  s = setGroupNote(s, 'locked', 'Remember the deadline');
  s = createGroup(s, { id: 'empty', title: 'Nothing', createdAt: 500, tabs: [] });
  return s;
}

const groupIds = (s: LibraryState, q: string) =>
  searchLibrary(s, q)
    .groups.map((h) => h.group.id)
    .sort();
const tabTitles = (s: LibraryState, g: Group, q: string) => {
  const m = matchGroup(g, q, { state: s });
  return m.tabIds ? g.tabs.filter((x) => m.tabIds!.has(x.id)).map((x) => x.title) : null;
};

describe('foldText', () => {
  it('lowercases and strips accents', () => {
    expect(foldText('Crème BRÛLÉE')).toBe('creme brulee');
    expect(foldText('ASCII Only')).toBe('ascii only');
    expect(foldText('Ångström naïve façade')).toBe('angstrom naive facade');
    expect(foldText('')).toBe('');
  });
});

describe('parseQuery', () => {
  it('parses free terms, phrases and alternation', () => {
    const q = parseQuery('React  "two Words" a|b');
    expect(q.isEmpty).toBe(false);
    expect(q.terms).toEqual([
      { kind: 'text', alts: ['react'], negated: false, phrase: false },
      { kind: 'text', alts: ['two words'], negated: false, phrase: true },
      { kind: 'text', alts: ['a', 'b'], negated: false, phrase: false },
    ]);
  });
  it('parses operators and negation', () => {
    const q = parseQuery('#"Big Corp" @réad -#home -foo is:starred|locked -is:pinned is:bogus');
    expect(q.terms.map((x) => [x.kind, x.alts, x.negated])).toEqual([
      ['folder', ['big corp'], false],
      ['tag', ['read'], false],
      ['folder', ['home'], true],
      ['text', ['foo'], true],
      ['is', ['starred', 'locked'], false],
      ['is', ['pinned'], true],
      ['text', ['is:bogus'], false],
    ]);
  });
  it('ignores empty tokens and treats lone symbols sensibly', () => {
    expect(parseQuery('').isEmpty).toBe(true);
    expect(parseQuery('   ').isEmpty).toBe(true);
    expect(parseQuery('# @ "" |').isEmpty).toBe(true);
    expect(parseQuery('-').terms).toEqual([{ kind: 'text', alts: ['-'], negated: false, phrase: false }]);
    expect(parseQuery('a||b').terms[0].alts).toEqual(['a', 'b']);
    // Unclosed quote runs to the end.
    expect(parseQuery('"open phrase').terms[0].alts).toEqual(['open phrase']);
  });
});

describe('matchGroup / searchLibrary', () => {
  const s = lib();
  it('empty query matches everything with all tabs', () => {
    expect(groupIds(s, '')).toEqual(['cafe', 'empty', 'locked', 'misc', 'react']);
    expect(matchGroup(s.groups.react, '', { state: s })).toEqual({ matches: true, tabIds: null, groupHit: false });
    expect(searchLibrary(s, '').tabCount).toBe(9);
  });
  it('free terms match tab title and URL, narrowing tabs', () => {
    expect(groupIds(s, 'react')).toEqual(['react']);
    expect(tabTitles(s, s.groups.react, 'react')).toEqual(['Quick Start – React', 'facebook/react']);
    expect(tabTitles(s, s.groups.react, 'vitejs')).toEqual(['Vite']); // URL/domain
    expect(searchLibrary(s, 'react').tabCount).toBe(2);
  });
  it('group title and note hits show all tabs', () => {
    const m = matchGroup(s.groups.react, 'frontend', { state: s });
    expect(m).toEqual({ matches: true, tabIds: null, groupHit: true });
    expect(matchGroup(s.groups.locked, 'deadline', { state: s }).groupHit).toBe(true);
  });
  it('is accent and case insensitive both ways', () => {
    expect(groupIds(s, 'CAFE')).toEqual(['cafe']);
    expect(groupIds(s, 'creme')).toEqual(['cafe']);
    expect(groupIds(s, 'crème')).toEqual(['cafe']);
  });
  it('requires all terms (AND), mixing group and tab hits', () => {
    expect(groupIds(s, 'react vite')).toEqual([]); // no single tab has both, group title has neither
    expect(tabTitles(s, s.groups.react, 'frontend vite')).toEqual(['Vite']);
    expect(groupIds(s, 'react facebook')).toEqual(['react']);
  });
  it('supports phrases', () => {
    expect(groupIds(s, '"quick start"')).toEqual(['react']);
    expect(groupIds(s, '"start quick"')).toEqual([]);
  });
  it('supports alternation', () => {
    expect(groupIds(s, 'vite|hacker')).toEqual(['misc', 'react']);
    expect(tabTitles(s, s.groups.misc, 'vite|hacker|video')).toEqual(['Hacker News', 'Video']);
    expect(matchGroup(s.groups.react, 'zzz|frontend', { state: s }).tabIds).toBeNull();
  });
  it('supports negation of terms', () => {
    expect(tabTitles(s, s.groups.react, '-react')).toEqual(['Vite']);
    expect(groupIds(s, '-frontend')).toEqual(['cafe', 'empty', 'locked', 'misc']);
    expect(tabTitles(s, s.groups.react, 'react -facebook')).toEqual(['Quick Start – React']);
    // A negation that removes nothing keeps "all tabs".
    expect(matchGroup(s.groups.react, '-zzz', { state: s }).tabIds).toBeNull();
    // A negation that removes every tab drops the group.
    expect(matchGroup(s.groups.locked, '-docs', { state: s }).matches).toBe(false);
  });
  it('#folder matches the folder or any ancestor by prefix', () => {
    expect(groupIds(s, '#work')).toEqual(['cafe', 'react']);
    expect(groupIds(s, '#cli')).toEqual(['cafe']);
    expect(groupIds(s, '#"big corp"')).toEqual(['cafe']);
    expect(groupIds(s, '#home')).toEqual(['locked']); // accent-folded "Hôme"
    expect(groupIds(s, '#corp')).toEqual([]); // prefix, not substring
    expect(groupIds(s, '-#work')).toEqual(['empty', 'locked', 'misc']);
    expect(groupIds(s, '#home|clients')).toEqual(['cafe', 'locked']);
  });
  it('@tag matches tag names by prefix', () => {
    expect(groupIds(s, '@read')).toEqual(['cafe']);
    expect(groupIds(s, '@"read later"')).toEqual(['cafe']);
    expect(groupIds(s, '@wo')).toEqual(['cafe']);
    expect(groupIds(s, '@later')).toEqual([]);
    expect(groupIds(s, '-@work').length).toBe(4);
  });
  it('is:starred matches starred groups and starred tabs', () => {
    expect(groupIds(s, 'is:starred')).toEqual(['cafe', 'misc']);
    expect(matchGroup(s.groups.cafe, 'is:starred', { state: s }).tabIds).toBeNull();
    expect(tabTitles(s, s.groups.misc, 'is:starred')).toEqual(['Hacker News']);
    expect(tabTitles(s, s.groups.misc, '-is:starred')).toEqual(['Mail', 'Video']);
    expect(groupIds(s, '-is:starred')).toEqual(['empty', 'locked', 'misc', 'react']);
  });
  it('is:locked and is:pinned', () => {
    expect(groupIds(s, 'is:locked')).toEqual(['locked']);
    expect(groupIds(s, '-is:locked')).toEqual(['cafe', 'empty', 'misc', 'react']);
    expect(groupIds(s, 'is:pinned')).toEqual(['misc']);
    expect(tabTitles(s, s.groups.misc, 'is:pinned')).toEqual(['Mail']);
    expect(groupIds(s, 'is:locked|pinned')).toEqual(['locked', 'misc']);
  });
  it('combines filters with terms', () => {
    expect(groupIds(s, '#work crème')).toEqual(['cafe']);
    expect(tabTitles(s, s.groups.cafe, '#work crème')).toEqual(['Crème brûlée recipe']);
    expect(groupIds(s, 'is:starred news')).toEqual(['misc']);
    expect(groupIds(s, 'is:starred mail')).toEqual([]);
  });
  it('accepts a parsed query and copes with dangling folder/tag refs', () => {
    const broken: LibraryState = {
      ...s,
      groups: { ...s.groups, x: { ...s.groups.react, id: 'x', folderId: 'gone', tagIds: ['nope'] } },
    };
    expect(matchGroup(broken.groups.x, parseQuery('#work'), { state: broken }).matches).toBe(false);
    expect(matchGroup(broken.groups.x, '@x', { state: broken }).matches).toBe(false);
  });
  it('handles folder cycles without hanging', () => {
    const cyc: LibraryState = {
      ...s,
      folders: { ...s.folders, work: { ...s.folders.work, parentId: 'big' } },
    };
    expect(matchGroup(cyc.groups.cafe, '#clients', { state: cyc }).matches).toBe(true);
  });
});

describe('highlightRanges', () => {
  it('returns merged ranges for free terms, mapped back to original indices', () => {
    expect(highlightRanges('Quick Start – React', 'react')).toEqual([[14, 19]]);
    expect(highlightRanges('Crème brûlée', 'creme brulee')).toEqual([
      [0, 5],
      [6, 12],
    ]);
    expect(highlightRanges('aaaa', 'aa')).toEqual([[0, 4]]);
    expect(highlightRanges('foo bar', 'foo|bar #x @y is:starred')).toEqual([
      [0, 3],
      [4, 7],
    ]);
    expect(highlightRanges('foo bar', 'bar -foo')).toEqual([[4, 7]]);
  });
  it('maps decomposed input and astral characters correctly', () => {
    const decomposed = 'Café au lait'; // "Café" with a combining accent
    const [[a, b]] = highlightRanges(decomposed, 'café');
    expect(decomposed.slice(a, b)).toBe('Café');
    const emoji = '🎉 party';
    const [[c, d]] = highlightRanges(emoji, 'party');
    expect(emoji.slice(c, d)).toBe('party');
  });
  it('returns nothing without positive terms or text', () => {
    expect(highlightRanges('abc', '')).toEqual([]);
    expect(highlightRanges('abc', '-abc')).toEqual([]);
    expect(highlightRanges('', 'abc')).toEqual([]);
    expect(highlightRanges('abc', parseQuery('zz'))).toEqual([]);
  });
});

describe('searchTabs', () => {
  it('ranks title prefix > title contains > url', () => {
    let s = emptyState();
    s = createGroup(s, {
      id: 'g',
      title: 'G',
      createdAt: 1,
      tabs: [t('https://react.dev/', 'Docs'), t('https://x.com/', 'Learn React'), t('https://y.com/', 'React hooks')],
    });
    expect(searchTabs(s, 'react').map((h) => h.tab.title)).toEqual(['React hooks', 'Learn React', 'Docs']);
    expect(searchTabs(s, 'react', 1)).toHaveLength(1);
    expect(searchTabs(s, 'react', 0)).toEqual([]);
    expect(searchTabs(s, '')).toEqual([]);
    expect(searchTabs(s, 'react')[0].group.id).toBe('g');
  });
  it('ranks group-only hits last and newer groups first on ties', () => {
    let s = emptyState();
    s = createGroup(s, { id: 'old', title: 'Old', createdAt: 1, tabs: [t('https://a.com/', 'Alpha')] });
    s = createGroup(s, { id: 'new', title: 'New', createdAt: 2, tabs: [t('https://b.com/', 'Alpha')] });
    s = createGroup(s, { id: 'alpha', title: 'Alpha group', createdAt: 3, tabs: [t('https://c.com/', 'Zed')] });
    expect(searchTabs(s, 'alpha').map((h) => h.group.id)).toEqual(['new', 'old', 'alpha']);
    // Operators work, and filters alone list tabs.
    expect(searchTabs(s, '-#x alpha').length).toBe(3);
    expect(searchTabs(lib(), 'is:pinned').map((h) => h.tab.title)).toEqual(['Mail']);
  });
});

describe('performance', () => {
  it('searches 20,000 tabs in 1,000 groups in under 50 ms', () => {
    const words = ['alpha', 'beta', 'gamma', 'delta', 'épsilon', 'zeta', 'theta', 'iota', 'kappa', 'lambda'];
    /** Builds a fresh 20,000-tab library, so nothing from an earlier search is cached on its objects. */
    const makeLibrary = (): LibraryState => {
      const groups: Record<string, Group> = {};
      for (let g = 0; g < 1000; g++) {
        const tabs: SavedTab[] = [];
        for (let i = 0; i < 20; i++) {
          const w = words[(g + i) % words.length];
          tabs.push({
            id: `t${g}-${i}`,
            url: `https://site${g % 97}.example.com/${w}/${i}?q=${g}`,
            title: `${w} article ${g}-${i} about things`,
          });
        }
        groups[`g${g}`] = {
          id: `g${g}`,
          title: `Group ${g}`,
          folderId: null,
          order: g,
          createdAt: g,
          updatedAt: g,
          tagIds: [],
          tabs,
        };
      }
      return { ...emptyState(), groups };
    };
    // Warm up the JIT on a separate small library so the timing measures search work, not compilation.
    const smallGroups = makeLibrary().groups;
    const small = Object.fromEntries(Object.entries(smallGroups).slice(0, 100));
    for (let i = 0; i < 3; i++) searchLibrary({ ...emptyState(), groups: { ...small } }, 'epsilon kappa -zzz');
    const queries = ['epsilon', 'site42 kappa', 'alpha|beta -article', '"article 5"', 'zzz', 'is:starred'];
    // A first search on a library folds every string (nothing cached yet). Shared CI machines pause a process now and
    // then, so the cold time is the best of three fresh libraries; the budget itself stays at 50 ms.
    let cold = Infinity;
    let s = makeLibrary();
    for (let attempt = 0; attempt < 3; attempt++) {
      s = makeLibrary();
      const t0 = performance.now();
      const r = searchLibrary(s, queries[0]);
      cold = Math.min(cold, performance.now() - t0);
      expect(r.groups.length).toBe(1000);
      expect(r.tabCount).toBe(2000);
    }
    const t1 = performance.now();
    for (const q of queries) searchLibrary(s, q);
    const warm = (performance.now() - t1) / queries.length;
    expect(cold).toBeLessThan(50);
    expect(warm).toBeLessThan(50);
  });
});
