import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { childFolders, emptyState, folderPath, groupsInFolder, type LibraryState } from '../model';
import { createFolder, createGroup, createTag, deleteTag, setFolderCollapsed, setGroupFlag, setGroupNote, setGroupTags } from '../ops';
import {
  applyImport,
  cleanTime,
  cleanUrl,
  detectFormat,
  exportJson,
  IMPORT_FORMAT_LABELS,
  IMPORT_FORMATS,
  parseImport,
  parsePipeText,
  splitPipeLine,
  type ImportResult,
} from '../io';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'io');
const fixture = (name: string) => readFileSync(join(dir, name), 'utf8');

const titles = (r: ImportResult) => r.groups.map((g) => g.title);
const urls = (r: ImportResult, i = 0) => r.groups[i].tabs.map((t) => t.url);

describe('detectFormat', () => {
  it.each([
    ['pipe-text.txt', 'pipe'],
    ['urls.txt', 'urls'],
    ['reference-export.json', 'reference'],
    ['reference-export-array.json', 'reference'],
    ['session-buddy.json', 'session-buddy'],
    ['session-buddy-legacy.json', 'session-buddy'],
    ['tab-session-manager.json', 'tab-session-manager'],
    ['toby.json', 'toby'],
    ['toby-v3.json', 'toby'],
  ])('%s -> %s', (file, format) => {
    expect(detectFormat(fixture(file))).toBe(format);
  });
  it('detects our own exports, raw states and unknown input', () => {
    expect(detectFormat(exportJson(emptyState()))).toBe('tabula-rasa');
    expect(detectFormat(JSON.stringify(emptyState()))).toBe('tabula-rasa');
    expect(detectFormat('﻿' + exportJson(emptyState()))).toBe('tabula-rasa');
    expect(detectFormat('{"hello": 1}')).toBeNull();
    expect(detectFormat('{broken json')).toBeNull();
    expect(detectFormat('just some words\nmore words')).toBeNull();
    expect(detectFormat('')).toBeNull();
    expect(detectFormat(42 as unknown as string)).toBeNull();
    expect(detectFormat('https://a.com/\n\nhttps://b.com/')).toBe('pipe');
    expect(detectFormat('https://a.com/\nhttps://b.com/\n\n')).toBe('urls');
    expect(IMPORT_FORMATS.every((f) => IMPORT_FORMAT_LABELS[f])).toBe(true);
    expect(IMPORT_FORMAT_LABELS.reference).toBe('TheTab (JSON export)');
  });
});

describe('pipe text', () => {
  it('parses the fixture, splitting on the first " | " only', () => {
    const r = parseImport(fixture('pipe-text.txt'));
    expect(r.format).toBe('pipe');
    expect(r.groups).toHaveLength(3);
    expect(r.skipped).toBe(2); // "not a url at all" and javascript:
    expect(r.groups[0].tabs.map((t) => t.title)).toEqual(['Quick Start – React', 'JavaScript | MDN', 'https://news.ycombinator.com/']);
    expect(urls(r, 1)).toEqual([
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'chrome://extensions/',
      'https://github.com/tabula-rasa/tabula-rasa/issues?q=is%3Aopen',
    ]);
    expect(r.groups[1].tabs[2].title).toBe('Issues · tabula-rasa/tabula-rasa | GitHub');
    expect(r.groups[2].tabs).toEqual([{ url: 'https://www.wikipedia.org/', title: 'https://www.wikipedia.org/' }]);
  });
  it('splitPipeLine handles bare URLs and empty titles', () => {
    expect(splitPipeLine('https://a.com/')).toEqual({ url: 'https://a.com/', title: '' });
    expect(splitPipeLine('https://a.com/ | a | b')).toEqual({ url: 'https://a.com/', title: 'a | b' });
  });
  it('caps long titles and keeps going after invalid lines', () => {
    const r = parsePipeText(`https://a.com/ | ${'x'.repeat(5000)}\nhttp:// | broken\nfoo:bar\n`);
    expect(r.groups[0].tabs[0].title).toHaveLength(2000);
    expect(r.skipped).toBe(2);
  });
});

describe('URL list', () => {
  it('imports one group, skipping invalid lines', () => {
    const r = parseImport(fixture('urls.txt'));
    expect(r.format).toBe('urls');
    expect(r.groups).toHaveLength(1);
    expect(urls(r)).toEqual(['https://example.com/', 'https://example.org/path?x=1', 'ftp://files.example.net/pub/']);
    expect(r.skipped).toBe(2);
    expect(r.groups[0].tabs[0].title).toBe('https://example.com/');
  });
  it('blank-line separated blocks of bare URLs read as pipe-text groups', () => {
    const r = parseImport('https://a.com/\nhttps://b.com/\n\nhttps://c.com/\nnope');
    expect(r.format).toBe('pipe');
    expect(r.groups.map((g) => g.tabs.length)).toEqual([2, 1]);
    expect(r.skipped).toBe(1);
  });
});

describe('reference extension export (best effort)', () => {
  it('parses folders (nested and flat refs) and groups with loose shapes', () => {
    const r = parseImport(fixture('reference-export.json'));
    expect(r.format).toBe('reference');
    expect(r.folders.map((f) => f.name)).toEqual(['Work', 'Clients', 'Reading', 'Papers']);
    const byName = Object.fromEntries(r.folders.map((f) => [f.name, f]));
    expect(byName.Clients.parentId).toBe(byName.Work.id);
    expect(byName.Papers.parentId).toBe(byName.Reading.id);
    expect(byName.Work.parentId).toBeNull();
    expect(titles(r)).toEqual(['Sprint planning', 'Attention', 'Loose']);
    const [sprint, attention, loose] = r.groups;
    expect(sprint.folderId).toBe(byName.Clients.id);
    expect(sprint.starred).toBe(true);
    expect(sprint.note).toBe('Q4 goals');
    expect(sprint.createdAt).toBe(1758873000000);
    expect(sprint.tabs[0]).toEqual({ url: 'https://linear.app/team/cycle', title: 'Cycle – Linear', pinned: true });
    expect(attention.folderId).toBe(byName.Papers.id);
    expect(attention.createdAt).toBe(Date.parse('2025-09-26T10:30:00Z'));
    expect(attention.tabs.map((t) => t.url)).toEqual(['https://arxiv.org/abs/1706.03762']);
    expect(loose.folderId).toBeNull();
    expect(loose.tabs[0].title).toBe('Loose link');
    expect(r.skipped).toBe(1);
  });
  it('parses a bare array of groups', () => {
    const r = parseImport(fixture('reference-export-array.json'));
    expect(titles(r)).toEqual(['Shopping']);
    expect(urls(r)).toEqual(['https://www.amazon.com/dp/B0', 'https://www.ebay.com/itm/1']);
  });
  it('accepts groups nested inside folders and survives folder cycles', () => {
    const r = parseImport(
      JSON.stringify({
        folders: [
          { id: 'x', name: 'X', parentId: 'y', groups: [{ title: 'In X', tabs: ['https://x.com/'] }] },
          { id: 'y', name: 'Y', parentId: 'x' },
        ],
      }),
    );
    expect(r.groups[0].folderId).toBe(r.folders[0].id);
    const s = applyImport(emptyState(), r, 'replace');
    expect(Object.values(s.folders)).toHaveLength(2);
    expect(Object.values(s.groups)[0].tabs[0].url).toBe('https://x.com/');
  });
});

describe('Session Buddy', () => {
  it('imports one group per collection, all windows flattened', () => {
    const r = parseImport(fixture('session-buddy.json'));
    expect(titles(r)).toEqual(['Morning research']);
    expect(urls(r)).toEqual(['https://scholar.google.com/', 'https://www.nature.com/', 'https://www.science.org/']);
    expect(r.groups[0].tabs[0].pinned).toBe(true);
    expect(r.groups[0].createdAt).toBe(1758873000000);
    expect(r.skipped).toBe(1);
  });
  it('imports the legacy sessions/windows/tabs shape', () => {
    const r = parseImport(fixture('session-buddy-legacy.json'));
    expect(titles(r)).toEqual(['Saved session']);
    expect(r.groups[0].tabs).toHaveLength(2);
    expect(r.groups[0].createdAt).toBe(1600000000000); // seconds converted
  });
});

describe('Tab Session Manager', () => {
  it('imports sessions with tabs ordered by index, tags mapped', () => {
    const r = parseImport(fixture('tab-session-manager.json'));
    expect(titles(r)).toEqual(['Dev work']);
    expect(urls(r)).toEqual(['https://github.com/', 'https://developer.chrome.com/docs/extensions', 'about:blank']);
    expect(r.groups[0].tabs[0].pinned).toBe(true);
    expect(r.groups[0].tabs[2].title).toBe('about:blank');
    expect(r.tags).toEqual([{ id: r.groups[0].tagIds[0], name: 'Work' }]);
    expect(r.skipped).toBe(1);
  });
  it('accepts a single session object', () => {
    const r = parseImport(JSON.stringify({ name: 'One', windows: { 1: { 1: { url: 'https://a.com/', title: 'A' } } } }));
    expect(r.format).toBe('tab-session-manager');
    expect(titles(r)).toEqual(['One']);
  });
});

describe('Toby', () => {
  it('imports lists as groups, preferring custom titles', () => {
    const r = parseImport(fixture('toby.json'));
    expect(titles(r)).toEqual(['Design inspiration']);
    expect(r.groups[0].tabs.map((t) => t.title)).toEqual(['Dribbble shots', 'Behance']);
    expect(r.skipped).toBe(1);
  });
  it('imports Toby groups as folders, dropping empty ones', () => {
    const r = parseImport(fixture('toby-v3.json'));
    expect(r.folders.map((f) => f.name)).toEqual(['Engineering']);
    expect(r.groups[0].folderId).toBe(r.folders[0].id);
    expect(titles(r)).toEqual(['Docs']);
  });
});

describe('parseImport errors and hardening', () => {
  it('throws friendly errors', () => {
    expect(() => parseImport('')).toThrow(/empty/);
    expect(() => parseImport('{"a":1}')).toThrow(/not a format/);
    expect(() => parseImport('{"a":')).toThrow(/damaged/);
    expect(() => parseImport('hello world')).toThrow(/No links found/);
    expect(() => parseImport('[{"title":"x","tabs":["javascript:alert(1)"]}]')).toThrow(/No tabs found.*1 invalid or unsupported entry was skipped/);
    expect(() => parseImport('[{"title":"x","tabs":["javascript:1","data:x,1"]}]')).toThrow(/2 invalid or unsupported entries were skipped/);
    expect(() => parseImport('{"lists":[{"cards":[]}]}')).toThrow(/^No tabs found to import\.$/);
  });
  it('cleanUrl only lets safe schemes through', () => {
    expect(cleanUrl('https://a.com/x')).toBe('https://a.com/x');
    expect(cleanUrl('  HTTPS://A.com/  ')).toBe('HTTPS://A.com/');
    expect(cleanUrl('JavaScript:alert(1)')).toBeNull();
    expect(cleanUrl('java\u0000script:alert(1)')).toBeNull();
    expect(cleanUrl('data:text/html,x')).toBeNull();
    expect(cleanUrl('vbscript:x')).toBeNull();
    expect(cleanUrl('https://')).toBeNull();
    expect(cleanUrl('https://a b.com/')).toBeNull();
    expect(cleanUrl('example.com')).toBeNull();
    expect(cleanUrl(5)).toBeNull();
    expect(cleanUrl('https://a.com/' + 'x'.repeat(40000))).toBeNull();
    expect(cleanUrl('about:blank')).toBe('about:blank');
    expect(cleanUrl('file:///home/me/a.pdf')).toBe('file:///home/me/a.pdf');
  });
  it('cleanTime accepts ms, seconds and date strings', () => {
    expect(cleanTime(1758873000000)).toBe(1758873000000);
    expect(cleanTime(1758873000)).toBe(1758873000000);
    expect(cleanTime('1758873000000')).toBe(1758873000000);
    expect(cleanTime('2025-09-26T10:30:00Z')).toBe(Date.parse('2025-09-26T10:30:00Z'));
    expect(cleanTime('nope')).toBeUndefined();
    expect(cleanTime(-1)).toBeUndefined();
    expect(cleanTime(1e20)).toBeUndefined();
    expect(cleanTime(null)).toBeUndefined();
  });
  it('validates every field of our own format', () => {
    const evil = {
      app: 'tabula-rasa',
      version: 1,
      data: {
        folders: [{ id: 'f', name: 42, parentId: 'missing', order: 'x' }, { name: 'no id' }, 'junk'],
        tags: [{ id: 't', name: '  ', color: 'red' }, { id: 't2', name: 'Ok', color: 'url(x)' }],
        groups: [
          {
            id: 'g',
            title: '<b>' + 'y'.repeat(3000),
            folderId: 'nope',
            tagIds: ['t', 't2', 5],
            note: 7,
            starred: 'yes',
            tabs: [{ url: 'javascript:1', title: 'x' }, { url: 'https://ok.com/', title: 9, favIconUrl: 'data:image/png,1', nativeGroup: { key: 'k', color: 'magenta' } }, null],
          },
          { tabs: 'nope' },
        ],
      },
    };
    const r = parseImport(JSON.stringify(evil));
    expect(r.folders).toEqual([{ id: 'f', name: 'Folder', parentId: null }]);
    expect(r.tags).toEqual([{ id: 't2', name: 'Ok' }]);
    const g = r.groups.find((x) => x.id === 'g')!;
    expect(g.title).toHaveLength(2000);
    expect(g.folderId).toBeNull();
    expect(g.tagIds).toEqual(['t2']);
    expect(g.note).toBeUndefined();
    expect(g.starred).toBeUndefined();
    expect(g.tabs).toEqual([{ url: 'https://ok.com/', title: 'https://ok.com/', nativeGroup: { key: 'k', title: '', color: 'grey' } }]);
    expect(r.skipped).toBe(2);
    expect(r.groups[1].tabs).toEqual([]);
  });
});

// ---------------- applyImport ----------------

function rich(): LibraryState {
  let s = emptyState();
  s = createFolder(s, { id: 'A', name: 'Alpha', createdAt: 1, color: '#ff0000' });
  s = createFolder(s, { id: 'B', name: 'Beta', createdAt: 2 });
  s = createFolder(s, { id: 'A1', name: 'Alpha child', parentId: 'A', createdAt: 3 });
  s = createFolder(s, { id: 'A2', name: 'Alpha second', parentId: 'A', createdAt: 4 });
  s = createFolder(s, { id: 'A1x', name: 'Deep', parentId: 'A1', createdAt: 5 });
  s = setFolderCollapsed(s, 'A1', true);
  s = createTag(s, { id: 'custom', name: 'Urgent', color: '#123456' });
  s = deleteTag(s, 'tag-shopping');
  s = createGroup(s, {
    id: 'g1',
    title: 'One',
    folderId: 'A1x',
    createdAt: 10,
    tabs: [
      { id: 'x1', url: 'https://a.com/', title: 'A | pipe', pinned: true, favIconUrl: 'https://a.com/favicon.ico' },
      { id: 'x2', url: 'https://b.com/', title: '', starred: true, nativeGroup: { key: 'n1', title: 'Native', color: 'blue' } },
    ],
  });
  s = createGroup(s, { id: 'g2', title: 'Two', folderId: 'A1x', createdAt: 11, tabs: [{ id: 'x3', url: 'https://c.com/', title: 'C' }] });
  s = createGroup(s, { id: 'g3', title: '', folderId: null, createdAt: 12, tabs: [{ id: 'x4', url: 'chrome://settings/', title: 'Settings' }] });
  s = createGroup(s, { id: 'g4', title: 'Locked empty', folderId: 'B', createdAt: 13, tabs: [], locked: true });
  s = setGroupNote(s, 'g1', 'Line one\nLine two');
  s = setGroupFlag(s, ['g1'], 'starred', true);
  s = setGroupFlag(s, ['g2'], 'collapsed', true);
  s = setGroupTags(s, 'g1', ['custom', 'tag-work']);
  return s;
}

/** Id-free description of a library for equivalence checks. */
function shape(s: LibraryState) {
  const folder = (id: string | null): unknown => ({
    groups: groupsInFolder(s, id).map((g) => ({
      title: g.title,
      note: g.note,
      starred: g.starred,
      locked: g.locked,
      collapsed: g.collapsed,
      createdAt: g.createdAt,
      tags: g.tagIds.map((t) => s.tags[t].name).sort(),
      tabs: g.tabs.map(({ id: _id, ...rest }) => rest),
    })),
    folders: childFolders(s, id).map((f) => ({ name: f.name, color: f.color, collapsed: f.collapsed, createdAt: f.createdAt, ...(folder(f.id) as object) })),
  });
  const tags = Object.values(s.tags)
    .sort((a, b) => a.order - b.order)
    .map((t) => [t.name, t.color]);
  return { root: folder(null), tags, deletedDefaultTags: s.deletedDefaultTags };
}

describe('applyImport', () => {
  it('round-trips export -> parse -> replace losslessly, including settings and rules', () => {
    const s = rich();
    const json = exportJson(s, { settings: { theme: 'dark' }, rules: [{ id: 'r' }], history: [{ url: 'https://h.com/' }], exportedAt: 0 });
    const r = parseImport(json);
    expect(r.format).toBe('tabula-rasa');
    expect(r.settings).toEqual({ theme: 'dark' });
    expect(r.rules).toEqual([{ id: 'r' }]);
    expect(r.history).toEqual([{ url: 'https://h.com/' }]);
    const back = applyImport(rich(), r, 'replace', { now: 999 });
    expect(shape(back)).toEqual(shape(s));
    // Fresh ids everywhere.
    expect(Object.keys(back.groups).some((id) => s.groups[id])).toBe(false);
    expect(Object.keys(back.folders).some((id) => s.folders[id])).toBe(false);
    // And again: a second round trip is stable.
    expect(shape(applyImport(emptyState(), parseImport(exportJson(back)), 'replace'))).toEqual(shape(s));
  });
  it('imports a raw LibraryState (snapshot) too', () => {
    const s = rich();
    const back = applyImport(emptyState(), parseImport(JSON.stringify(s)), 'replace');
    expect(shape(back)).toEqual(shape(s));
  });
  it('merge puts groups on top, appends folders, maps tags case-insensitively', () => {
    const base = rich();
    const r = parseImport(
      JSON.stringify({
        app: 'tabula-rasa',
        version: 1,
        data: {
          folders: [{ id: 'nf', name: 'Imported', parentId: null, order: 1 }],
          tags: [
            { id: 'i1', name: 'urgent', color: '#000000', order: 1 },
            { id: 'i2', name: 'Brand New', color: '#abcdef', order: 2 },
          ],
          groups: [
            { id: 'a', title: 'Top A', folderId: null, order: 1, tagIds: ['i1', 'i2'], tabs: [{ url: 'https://n.com/', title: 'N' }] },
            { id: 'b', title: 'Top B', folderId: null, order: 2, tagIds: [], tabs: [{ url: 'https://m.com/', title: 'M' }] },
            { id: 'c', title: 'In folder', folderId: 'nf', order: 1, tagIds: [], tabs: [{ url: 'https://o.com/', title: 'O' }] },
          ],
        },
      }),
    );
    const s = applyImport(base, r, 'merge', { now: 5000 });
    const root = groupsInFolder(s, null).map((g) => g.title);
    expect(root).toEqual(['Top A', 'Top B', '']);
    expect(childFolders(s, null).map((f) => f.name)).toEqual(['Alpha', 'Beta', 'Imported']);
    const topA = groupsInFolder(s, null)[0];
    expect(topA.tagIds).toContain('custom'); // existing "Urgent"
    expect(s.tags.custom.color).toBe('#123456'); // merge keeps existing colour
    const created = Object.values(s.tags).find((t) => t.name === 'Brand New')!;
    expect(created.color).toBe('#abcdef');
    expect(topA.tagIds).toContain(created.id);
    expect(topA.createdAt).toBe(5000);
    expect(Object.keys(s.groups)).toHaveLength(7);
    // Input untouched.
    expect(shape(base)).toEqual(shape(rich()));
  });
  it('merge into a target folder nests the import there', () => {
    const r = parseImport(fixture('reference-export.json'));
    const s = applyImport(rich(), r, 'merge', { targetFolderId: 'B', now: 1 });
    const papers = Object.values(s.folders).find((f) => f.name === 'Papers')!;
    expect(folderPath(s, papers.id).map((f) => f.name)).toEqual(['Beta', 'Reading', 'Papers']);
    expect(groupsInFolder(s, 'B').map((g) => g.title)).toEqual(['Loose', 'Locked empty']);
    // Unknown target falls back to the root.
    const s2 = applyImport(rich(), r, 'merge', { targetFolderId: 'nope', now: 1 });
    expect(childFolders(s2, null).map((f) => f.name)).toEqual(['Alpha', 'Beta', 'Work', 'Reading']);
  });
  it('replace ignores the target folder, gives untitled groups descending times and colours new tags', () => {
    const r = parseImport(fixture('tab-session-manager.json'));
    const s = applyImport(rich(), r, 'replace', { targetFolderId: 'A', now: 1000 });
    expect(Object.keys(s.folders)).toHaveLength(0);
    const [g] = Object.values(s.groups);
    expect(g.createdAt).toBe(1758873000000);
    expect(g.tagIds).toEqual(['tag-work']);
    const one = applyImport(emptyState(), parseImport('https://a.com/\n\nhttps://b.com/'), 'replace', { now: 1000 });
    expect(groupsInFolder(one, null).map((x) => x.createdAt)).toEqual([1000, 999]);
    const tagged = applyImport(emptyState(), { format: 'reference', groups: [], folders: [], tags: [{ id: 'q', name: 'Fresh' }, { id: 'e', name: ' ' }], skipped: 0 }, 'merge');
    expect(Object.values(tagged.tags).find((t) => t.name === 'Fresh')!.color).toMatch(/^#/);
  });
  it('preserves group and tab order across many imported groups', () => {
    const text = Array.from({ length: 50 }, (_, i) => `https://s${i}.com/ | ${i}\nhttps://t${i}.com/`).join('\n\n');
    const s = applyImport(rich(), parseImport(text), 'merge', { now: 1 });
    const titles = groupsInFolder(s, null).map((g) => g.tabs[0]?.title);
    expect(titles.slice(0, 50)).toEqual(Array.from({ length: 50 }, (_, i) => String(i)));
  });
});
