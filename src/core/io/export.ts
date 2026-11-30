/** Exporters. All pure: they take state/groups and return strings. */
import { childFolders, folderPath, groupsInFolder, type Folder, type Group, type Id, type LibraryState, type SavedTab } from '../model';
import { escapeHtml, groupLabel, isLinkable } from './types';

export const EXPORT_APP = 'tabula-rasa';
export const EXPORT_VERSION = 1;

export interface ExportExtras {
  settings?: unknown;
  rules?: unknown;
  history?: unknown;
  /** Export time (ms); defaults to now. */
  exportedAt?: number;
}

/** Folders in tree order (depth first, siblings by order). */
function foldersInTreeOrder(state: LibraryState): Folder[] {
  const out: Folder[] = [];
  const seen = new Set<Id>();
  const walk = (parentId: Id | null) => {
    for (const f of childFolders(state, parentId)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push(f);
      walk(f.id);
    }
  };
  walk(null);
  // Anything unreachable (dangling parent) still gets exported.
  for (const f of Object.values(state.folders)) if (!seen.has(f.id)) out.push(f);
  return out;
}

/** Groups in tree order: unfiled first, then each folder's groups in manual order. */
export function groupsInTreeOrder(state: LibraryState): Group[] {
  const out: Group[] = [...groupsInFolder(state, null)];
  for (const f of foldersInTreeOrder(state)) out.push(...groupsInFolder(state, f.id));
  const seen = new Set(out.map((g) => g.id));
  for (const g of Object.values(state.groups)) if (!seen.has(g.id)) out.push(g);
  return out;
}

/** Lossless JSON export: `{ app: 'tabula-rasa', version: 1, exportedAt, data: { folders, tags, groups, ... } }`. */
export function exportJson(state: LibraryState, extras: ExportExtras = {}): string {
  const data: Record<string, unknown> = {
    schemaVersion: state.version,
    folders: foldersInTreeOrder(state),
    tags: Object.values(state.tags).sort((a, b) => a.order - b.order),
    groups: groupsInTreeOrder(state),
    deletedDefaultTags: state.deletedDefaultTags ?? [],
  };
  if (extras.settings !== undefined) data.settings = extras.settings;
  if (extras.rules !== undefined) data.rules = extras.rules;
  if (extras.history !== undefined) data.history = extras.history;
  return JSON.stringify(
    { app: EXPORT_APP, version: EXPORT_VERSION, exportedAt: new Date(extras.exportedAt ?? Date.now()).toISOString(), data },
    null,
    2,
  );
}

const oneLine = (s: string) => s.replace(/\s*[\r\n]+\s*/g, ' ').trim();

function pipeLine(t: SavedTab): string {
  const title = oneLine(t.title);
  return title ? `${t.url} | ${title}` : t.url;
}

/** OneTab-style text: `URL | Title` per line, a blank line between groups. */
export function toPipeText(groups: Group[]): string {
  return groups
    .filter((g) => g.tabs.length)
    .map((g) => g.tabs.map(pipeLine).join('\n'))
    .join('\n\n');
}

/** One URL per line. */
export function toUrlList(groups: Group[]): string {
  return groups.flatMap((g) => g.tabs.map((t) => t.url)).join('\n');
}

// ---------------- Markdown ----------------

const mdText = (s: string) => oneLine(s).replace(/([\\`*_[\]<>#|])/g, '\\$1');
const mdUrl = (u: string) => u.replace(/[()\s<>]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
const mdLink = (t: SavedTab) => `[${mdText(t.title || t.url)}](${mdUrl(t.url)})`;

const pathNames = (state: LibraryState, folderId: Id | null) =>
  folderPath(state, folderId)
    .map((f) => f.name)
    .join(' / ');

const tagNames = (state: LibraryState, g: Group) => g.tagIds.map((id) => state.tags[id]?.name).filter((n): n is string => !!n);

export function toMarkdown(groups: Group[], state: LibraryState): string {
  const parts: string[] = [];
  for (const g of groups) {
    const lines = [`## ${mdText(groupLabel(g))}`];
    const meta = [pathNames(state, g.folderId), tagNames(state, g).join(', ')].filter(Boolean).map(mdText);
    if (meta.length) lines.push('', `_${meta.join(' · ')}_`);
    if (g.note) lines.push('', ...g.note.split('\n').map((l) => `> ${l}`.trimEnd()));
    lines.push('', ...g.tabs.map((t) => `- ${t.starred ? '★ ' : ''}${mdLink(t)}`));
    parts.push(lines.join('\n'));
  }
  return parts.join('\n\n') + (parts.length ? '\n' : '');
}

// ---------------- CSV ----------------

/** RFC 4180 cell with spreadsheet formula-injection guard. */
export function csvCell(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(groups: Group[], state: LibraryState): string {
  const rows = [['Folder', 'Group', 'Title', 'URL', 'Starred', 'Saved at']];
  for (const g of groups) {
    const folder = pathNames(state, g.folderId);
    const saved = new Date(g.createdAt).toISOString();
    for (const t of g.tabs) rows.push([folder, groupLabel(g), t.title, t.url, t.starred ? 'yes' : '', saved]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------------- Bookmarks HTML ----------------

const secs = (ms: number) => String(Math.floor(ms / 1000));

/**
 * Netscape bookmark file. Everything sits in a "Tabula Rasa" folder; library folders nest as folders and each group
 * becomes a folder of its tabs. With `groups`, only those groups (and the folders that lead to them) are included.
 */
export function toBookmarksHtml(state: LibraryState, groups?: Group[]): string {
  const selected = groups ? new Set(groups.map((g) => g.id)) : null;
  const pick = (list: Group[]) => (selected ? list.filter((g) => selected.has(g.id)) : list);
  const out: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file.',
    '     It will be read and overwritten.',
    '     DO NOT EDIT! -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ];
  const ind = (d: number) => '    '.repeat(d);
  const groupBlock = (g: Group, d: number) => {
    out.push(`${ind(d)}<DT><H3 ADD_DATE="${secs(g.createdAt)}">${escapeHtml(groupLabel(g))}</H3>`);
    out.push(`${ind(d)}<DL><p>`);
    for (const t of g.tabs) {
      if (!isLinkable(t.url)) continue;
      out.push(`${ind(d + 1)}<DT><A HREF="${escapeHtml(t.url)}" ADD_DATE="${secs(g.createdAt)}">${escapeHtml(t.title || t.url)}</A>`);
    }
    out.push(`${ind(d)}</DL><p>`);
  };
  // Which folders lead to a selected group.
  const keep = new Set<Id>();
  if (selected) for (const g of groups as Group[]) for (const f of folderPath(state, g.folderId)) keep.add(f.id);
  const seen = new Set<Id>();
  const folderBlock = (parentId: Id | null, d: number) => {
    for (const g of pick(groupsInFolder(state, parentId))) groupBlock(g, d);
    for (const f of childFolders(state, parentId)) {
      if (seen.has(f.id) || (selected && !keep.has(f.id))) continue;
      seen.add(f.id);
      out.push(`${ind(d)}<DT><H3 ADD_DATE="${secs(f.createdAt)}">${escapeHtml(f.name)}</H3>`);
      out.push(`${ind(d)}<DL><p>`);
      folderBlock(f.id, d + 1);
      out.push(`${ind(d)}</DL><p>`);
    }
  };
  out.push(`${ind(1)}<DT><H3>Tabula Rasa</H3>`);
  out.push(`${ind(1)}<DL><p>`);
  folderBlock(null, 2);
  // Groups whose folder no longer exists.
  for (const g of pick(Object.values(state.groups))) if (g.folderId && !state.folders[g.folderId]) groupBlock(g, 2);
  out.push(`${ind(1)}</DL><p>`);
  out.push('</DL><p>');
  return out.join('\n') + '\n';
}

// ---------------- Shareable HTML page ----------------

const SHARE_CSS = `
:root{--bg:#fffdf7;--fg:#111;--muted:#555;--card:#fff;--line:#111;--accent:#2f5bff}
@media (prefers-color-scheme:dark){:root{--bg:#111318;--fg:#f2f2f2;--muted:#a8a8a8;--card:#1b1e26;--line:#f2f2f2;--accent:#7d98ff}}
*{box-sizing:border-box}
body{margin:0;padding:24px 16px;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto}
h1{font-size:28px;margin:0 0 4px}
.meta{color:var(--muted);margin:0 0 24px;font-size:14px}
section{background:var(--card);border:2px solid var(--line);box-shadow:4px 4px 0 var(--line);padding:16px;margin:0 0 20px}
h2{font-size:18px;margin:0 0 8px;overflow-wrap:anywhere}
.note{white-space:pre-wrap;color:var(--muted);margin:0 0 8px}
ul{list-style:none;margin:0;padding:0}
li{padding:6px 0;border-top:1px solid color-mix(in srgb,var(--line) 15%,transparent);overflow-wrap:anywhere}
li:first-child{border-top:0}
a{color:var(--accent);font-weight:600;text-decoration:none}
a:hover,a:focus{text-decoration:underline}
.url{display:block;color:var(--muted);font-size:13px}
footer{color:var(--muted);font-size:13px;text-align:center;margin-top:24px}
`.trim();

/** A standalone page listing the groups and their links: no scripts, no external resources, everything escaped. */
export function toShareHtml(groups: Group[], title: string): string {
  const tabCount = groups.reduce((n, g) => n + g.tabs.length, 0);
  const pageTitle = escapeHtml(oneLine(title) || 'Shared tabs');
  const sections = groups.map((g) => {
    const items = g.tabs.map((t) => {
      const label = escapeHtml(t.title || t.url);
      const url = escapeHtml(t.url);
      const link = isLinkable(t.url) ? `<a href="${url}" rel="noopener noreferrer">${label}</a>` : `<strong>${label}</strong>`;
      return `      <li>${link}<span class="url">${url}</span></li>`;
    });
    return [
      '  <section>',
      `    <h2>${escapeHtml(groupLabel(g))}</h2>`,
      ...(g.note ? [`    <p class="note">${escapeHtml(g.note)}</p>`] : []),
      '    <ul>',
      ...items,
      '    </ul>',
      '  </section>',
    ].join('\n');
  });
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${pageTitle}</title>
<style>
${SHARE_CSS}
</style>
</head>
<body>
<main>
  <h1>${pageTitle}</h1>
  <p class="meta">${groups.length} ${groups.length === 1 ? 'group' : 'groups'} · ${tabCount} ${tabCount === 1 ? 'link' : 'links'}</p>
${sections.join('\n')}
  <footer>Shared from Tabula Rasa</footer>
</main>
</body>
</html>
`;
}

// ---------------- Clipboard ----------------

export type CopyTextFormat = 'title-url' | 'url' | 'markdown' | 'pipe';

export function copyText(tabs: SavedTab[], format: CopyTextFormat): string {
  switch (format) {
    case 'url':
      return tabs.map((t) => t.url).join('\n');
    case 'markdown':
      return tabs.map((t) => `- ${mdLink(t)}`).join('\n');
    case 'pipe':
      return tabs.map(pipeLine).join('\n');
    case 'title-url':
    default:
      return tabs.map((t) => `${oneLine(t.title) || t.url}\n${t.url}`).join('\n\n');
  }
}
