import { describe, expect, it } from 'vitest';
import { emptyState, type Group, type LibraryState } from '../model';
import { createFolder, createGroup, setGroupNote, setGroupTags } from '../ops';
import {
  copyText,
  csvCell,
  exportJson,
  groupsInTreeOrder,
  parseImport,
  toBookmarksHtml,
  toCsv,
  toMarkdown,
  toPipeText,
  toShareHtml,
  toUrlList,
} from '../io';

const T0 = Date.UTC(2026, 8, 26, 10, 30);

function lib(): LibraryState {
  let s = emptyState();
  s = createFolder(s, { id: 'W', name: 'Work & <Stuff>', createdAt: T0 });
  s = createFolder(s, { id: 'C', name: 'Clients', parentId: 'W', createdAt: T0 });
  s = createFolder(s, { id: 'E', name: 'Empty folder', createdAt: T0 });
  s = createGroup(s, {
    id: 'g1',
    title: 'Research "quotes", commas',
    folderId: 'C',
    createdAt: T0,
    tabs: [
      { id: 'a', url: 'https://example.com/a?x=1&y=2', title: 'A <script>alert(1)</script> | pipe', starred: true },
      { id: 'b', url: 'https://example.com/b (1)', title: '=HYPERLINK("http://evil")' },
      { id: 'c', url: 'chrome://settings/', title: 'Line\nbreak' },
    ],
  });
  s = setGroupNote(s, 'g1', 'First line\nSecond <line>');
  s = setGroupTags(s, 'g1', ['tag-work', 'tag-research']);
  s = createGroup(s, { id: 'g2', title: '', folderId: null, createdAt: T0 + 60_000, tabs: [{ id: 'd', url: 'https://d.com/', title: '' }] });
  s = createGroup(s, { id: 'g3', title: 'Empty', folderId: null, createdAt: T0, tabs: [] });
  return s;
}

const groupsOf = (s: LibraryState, ...ids: string[]): Group[] => ids.map((id) => s.groups[id]);

describe('exportJson', () => {
  it('writes the format marker and ordered data', () => {
    const s = lib();
    const out = JSON.parse(exportJson(s, { exportedAt: T0 }));
    expect(out.app).toBe('tabula-rasa');
    expect(out.version).toBe(1);
    expect(out.exportedAt).toBe('2026-09-26T10:30:00.000Z');
    expect(out.data.folders.map((f: { id: string }) => f.id)).toEqual(['W', 'C', 'E']);
    expect(out.data.groups.map((g: { id: string }) => g.id)).toEqual(['g3', 'g2', 'g1']);
    expect(out.data.tags).toHaveLength(5);
    expect(out.data.settings).toBeUndefined();
    expect(typeof JSON.parse(exportJson(s)).exportedAt).toBe('string');
  });
  it('includes orphans so nothing is lost', () => {
    const s = lib();
    const broken: LibraryState = {
      ...s,
      folders: { ...s.folders, O: { id: 'O', name: 'Orphan', parentId: 'gone', order: 1, createdAt: 1 } },
      groups: { ...s.groups, go: { ...s.groups.g2, id: 'go', folderId: 'gone' } },
    };
    const out = JSON.parse(exportJson(broken));
    expect(out.data.folders.map((f: { id: string }) => f.id)).toContain('O');
    expect(groupsInTreeOrder(broken).map((g) => g.id)).toContain('go');
  });
});

describe('toPipeText and toUrlList', () => {
  it('writes URL | Title lines with blank lines between groups and re-imports', () => {
    const s = lib();
    const text = toPipeText(groupsOf(s, 'g1', 'g3', 'g2'));
    expect(text).toBe(
      [
        'https://example.com/a?x=1&y=2 | A <script>alert(1)</script> | pipe',
        'https://example.com/b (1) | =HYPERLINK("http://evil")',
        'chrome://settings/ | Line break',
        '',
        'https://d.com/',
      ].join('\n'),
    );
    const back = parseImport(text);
    expect(back.groups[0].tabs[0].title).toBe('A <script>alert(1)</script> | pipe');
  });
  it('lists URLs', () => {
    const s = lib();
    expect(toUrlList(groupsOf(s, 'g1', 'g2'))).toBe('https://example.com/a?x=1&y=2\nhttps://example.com/b (1)\nchrome://settings/\nhttps://d.com/');
    expect(toUrlList([])).toBe('');
  });
});

describe('toMarkdown', () => {
  it('writes headings, folder/tag line, note quote and escaped links', () => {
    const s = lib();
    const md = toMarkdown(groupsOf(s, 'g1', 'g2'), s);
    expect(md).toContain('## Research "quotes", commas');
    expect(md).toContain('_Work & \\<Stuff\\> / Clients · Work, Research_');
    expect(md).toContain('> First line\n> Second <line>');
    expect(md).toContain('- ★ [A \\<script\\>alert(1)\\</script\\> \\| pipe](https://example.com/a?x=1&y=2)');
    expect(md).toContain('- [=HYPERLINK("http://evil")](https://example.com/b%20%281%29)');
    expect(md).toContain('- [Line break](chrome://settings/)');
    expect(md).toMatch(/## \d{4}-\d\d-\d\d \d\d:\d\d\n\n- \[https:\/\/d\.com\/\]\(https:\/\/d\.com\/\)\n$/);
    expect(toMarkdown([], s)).toBe('');
  });
});

describe('toCsv', () => {
  it('quotes per RFC 4180 and guards formulas', () => {
    const s = lib();
    const csv = toCsv(groupsOf(s, 'g1'), s);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('Folder,Group,Title,URL,Starred,Saved at');
    expect(lines[1]).toBe(
      'Work & <Stuff> / Clients,"Research ""quotes"", commas",A <script>alert(1)</script> | pipe,https://example.com/a?x=1&y=2,yes,2026-09-26T10:30:00.000Z',
    );
    expect(lines[2]).toContain(`,"'=HYPERLINK(""http://evil"")",`);
    expect(csv).toContain('"Line\nbreak"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
  it('csvCell guards every dangerous prefix', () => {
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tx')).toBe("'\tx");
    expect(csvCell('=1,2')).toBe(`"'=1,2"`);
    expect(csvCell('plain')).toBe('plain');
  });
});

describe('toBookmarksHtml', () => {
  it('writes a Netscape file with nested folders, one folder per group, escaped', () => {
    const s = lib();
    const html = toBookmarksHtml(s);
    expect(html.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>')).toBe(true);
    expect(html).toContain('<DT><H3>Tabula Rasa</H3>');
    expect(html).toContain('>Work &amp; &lt;Stuff&gt;</H3>');
    expect(html).toContain('>Empty folder</H3>');
    expect(html).toContain('<A HREF="https://example.com/a?x=1&amp;y=2" ADD_DATE="1790418600">A &lt;script&gt;alert(1)&lt;/script&gt; | pipe</A>');
    expect(html).toContain('>Research &quot;quotes&quot;, commas</H3>');
    expect(html).not.toContain('<script>');
    // Balanced lists.
    expect(html.match(/<DL><p>/g)!.length).toBe(html.match(/<\/DL><p>/g)!.length);
    // Nesting order: Work > Clients > group.
    expect(html.indexOf('Work &amp;')).toBeLessThan(html.indexOf('>Clients<'));
    expect(html.indexOf('>Clients<')).toBeLessThan(html.indexOf('Research &quot;'));
  });
  it('limits output to the selected groups and the folders leading to them', () => {
    const s = lib();
    const html = toBookmarksHtml(s, groupsOf(s, 'g1'));
    expect(html).toContain('>Clients</H3>');
    expect(html).not.toContain('Empty folder');
    expect(html).not.toContain('https://d.com/');
    const root = toBookmarksHtml(s, groupsOf(s, 'g2'));
    expect(root).not.toContain('Clients');
    expect(root).toContain('HREF="https://d.com/"');
  });
  it('skips unsafe URLs and keeps groups whose folder is gone', () => {
    const s = lib();
    const odd: LibraryState = {
      ...s,
      groups: { ...s.groups, x: { ...s.groups.g2, id: 'x', title: 'Orphan', folderId: 'gone', tabs: [{ id: 'z', url: 'javascript:alert(1)', title: 'bad' }] } },
    };
    const html = toBookmarksHtml(odd);
    expect(html).toContain('>Orphan</H3>');
    expect(html).not.toContain('javascript:');
  });
});

describe('toShareHtml', () => {
  it('produces a self-contained, script-free, escaped page', () => {
    const s = lib();
    const html = toShareHtml(groupsOf(s, 'g1', 'g2'), 'My <links>');
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<title>My &lt;links&gt;</title>');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son\w+=/i);
    expect(html).not.toMatch(/(src|href)="(?!https:\/\/|chrome:)/);
    expect(html).toContain('<a href="https://example.com/a?x=1&amp;y=2" rel="noopener noreferrer">A &lt;script&gt;alert(1)&lt;/script&gt; | pipe</a>');
    expect(html).toContain('<p class="note">First line\nSecond &lt;line&gt;</p>');
    expect(html).toContain('2 groups · 4 links');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelectorAll('section')).toHaveLength(2);
    expect(doc.querySelectorAll('a')).toHaveLength(4);
    expect(doc.querySelector('h1')!.textContent).toBe('My <links>');
  });
  it('does not link unsafe URLs and handles singular counts and blank titles', () => {
    const g: Group = { ...lib().groups.g2, tabs: [{ id: 'z', url: 'javascript:alert(1)', title: 'x' }] };
    const html = toShareHtml([g], '  ');
    expect(html).toContain('<title>Shared tabs</title>');
    expect(html).toContain('1 group · 1 link');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('<strong>x</strong>');
  });
});

describe('copyText', () => {
  const tabs = lib().groups.g1.tabs;
  it('supports every format', () => {
    expect(copyText(tabs, 'url')).toBe('https://example.com/a?x=1&y=2\nhttps://example.com/b (1)\nchrome://settings/');
    expect(copyText(tabs.slice(2), 'title-url')).toBe('Line break\nchrome://settings/');
    expect(copyText([{ id: 'q', url: 'https://q.com/', title: '' }, tabs[2]], 'title-url')).toBe('https://q.com/\nhttps://q.com/\n\nLine break\nchrome://settings/');
    expect(copyText(tabs.slice(1, 2), 'markdown')).toBe('- [=HYPERLINK("http://evil")](https://example.com/b%20%281%29)');
    expect(copyText(tabs.slice(0, 1), 'pipe')).toBe('https://example.com/a?x=1&y=2 | A <script>alert(1)</script> | pipe');
    expect(copyText([], 'url')).toBe('');
  });
});
