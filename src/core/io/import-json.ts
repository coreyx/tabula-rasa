/** JSON importers: Tabula Rasa, TheTab (best effort), Session Buddy, Tab Session Manager, Toby. */
import {
  asArray,
  cleanColor,
  cleanNativeGroup,
  cleanNote,
  cleanText,
  cleanTime,
  cleanUrl,
  isObj,
  makeTab,
  pick,
  tempIds,
  type ImportedFolder,
  type ImportedGroup,
  type ImportedTab,
  type ImportedTag,
  type ImportFormat,
  type ImportResult,
} from './types';

type Obj = Record<string, unknown>;

const values = (v: unknown): unknown[] => (Array.isArray(v) ? v : isObj(v) ? Object.values(v) : []);
const flag = (v: unknown): boolean | undefined => (v === true ? true : undefined);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** Our own exports store exact epoch milliseconds; keep them as-is (no seconds heuristic). */
const exactTime = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 8.64e15 ? v : cleanTime(v));

function result(format: ImportFormat, groups: ImportedGroup[], folders: ImportedFolder[] = [], tags: ImportedTag[] = [], skipped = 0): ImportResult {
  return { format, groups, folders, tags, skipped };
}

/** Drops undefined keys so imported objects stay tidy. */
function compact<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

// ---------------- Tabula Rasa ----------------

export function isTabulaRasa(json: unknown): boolean {
  if (!isObj(json)) return false;
  if (json.app === 'tabula-rasa') return true;
  // A raw LibraryState (e.g. a downloaded snapshot).
  return isObj(json.folders) && isObj(json.groups) && isObj(json.tags) && typeof json.version === 'number';
}

/** Lossless import of our own export (or a raw LibraryState). */
export function parseTabulaRasa(json: Obj): ImportResult {
  const data = isObj(json.data) ? json.data : json;
  let skipped = 0;

  const folders: ImportedFolder[] = [];
  const rawFolders = values(data.folders).filter(isObj);
  const folderIds = new Set(rawFolders.map((f) => f.id).filter((id): id is string => typeof id === 'string'));
  // Sibling order is array order, so sort by the stored order value.
  for (const f of [...rawFolders].sort((a, b) => num(a.order, 0) - num(b.order, 0))) {
    if (typeof f.id !== 'string') continue;
    folders.push(
      compact({
        id: f.id,
        name: cleanText(f.name) || 'Folder',
        parentId: typeof f.parentId === 'string' && folderIds.has(f.parentId) ? f.parentId : null,
        color: typeof f.color === 'string' ? cleanText(f.color, 64) || undefined : undefined,
        collapsed: flag(f.collapsed),
        createdAt: exactTime(f.createdAt),
      }),
    );
  }

  const tags: ImportedTag[] = [];
  const rawTags = values(data.tags).filter(isObj);
  for (const t of [...rawTags].sort((a, b) => num(a.order, 0) - num(b.order, 0))) {
    const name = cleanText(t.name, 200);
    if (typeof t.id !== 'string' || !name) continue;
    tags.push(compact({ id: t.id, name, color: cleanColor(t.color) }));
  }
  const tagIds = new Set(tags.map((t) => t.id));

  const groups: ImportedGroup[] = [];
  const rawGroups = values(data.groups).filter(isObj);
  for (const g of [...rawGroups].sort((a, b) => num(a.order, 0) - num(b.order, 0))) {
    const tabs: ImportedTab[] = [];
    for (const t of asArray(g.tabs)) {
      const url = isObj(t) ? cleanUrl(t.url) : null;
      if (!isObj(t) || !url) {
        skipped++;
        continue;
      }
      tabs.push(
        compact({
          url,
          title: typeof t.title === 'string' ? cleanText(t.title) : url,
          favIconUrl: cleanUrl(t.favIconUrl) ?? undefined,
          pinned: flag(t.pinned),
          starred: flag(t.starred),
          nativeGroup: cleanNativeGroup(t.nativeGroup),
        }),
      );
    }
    const note = cleanNote(g.note);
    groups.push(
      compact({
        id: typeof g.id === 'string' ? g.id : `g${groups.length + 1}`,
        title: cleanText(g.title),
        folderId: typeof g.folderId === 'string' && folderIds.has(g.folderId) ? g.folderId : null,
        tabs,
        tagIds: asArray(g.tagIds).filter((id): id is string => typeof id === 'string' && tagIds.has(id)),
        createdAt: exactTime(g.createdAt),
        updatedAt: exactTime(g.updatedAt),
        note: note || undefined,
        starred: flag(g.starred),
        locked: flag(g.locked),
        collapsed: flag(g.collapsed),
      }),
    );
  }

  const res = result('tabula-rasa', groups, folders, tags, skipped);
  if (data.settings !== undefined) res.settings = data.settings;
  if (data.rules !== undefined) res.rules = data.rules;
  if (data.history !== undefined) res.history = data.history;
  const deleted = asArray(data.deletedDefaultTags).filter((x): x is string => typeof x === 'string');
  if (deleted.length) res.deletedDefaultTags = deleted;
  return res;
}

// ---------------- The reference extension (best effort) ----------------

const GROUP_KEYS = ['groups', 'tabGroups', 'lists', 'sessions', 'items'];
const TAB_KEYS = ['tabs', 'urls', 'links', 'items', 'bookmarks'];

function looseTabs(raw: unknown): { tabs: ImportedTab[]; skipped: number } {
  const tabs: ImportedTab[] = [];
  let skipped = 0;
  for (const t of asArray(raw)) {
    const tab =
      typeof t === 'string'
        ? makeTab(t, '')
        : isObj(t)
          ? makeTab(t.url ?? t.href ?? t.link, pick(t, 'title', 'name', 'label'), compact({ pinned: flag(t.pinned), starred: flag(t.starred ?? t.favorite) }))
          : null;
    if (tab) tabs.push(tab);
    else skipped++;
  }
  return { tabs, skipped };
}

const tabsOf = (g: Obj): unknown => TAB_KEYS.map((k) => g[k]).find(Array.isArray);

function looksLikeGroupList(v: unknown): v is Obj[] {
  return Array.isArray(v) && v.some((g) => isObj(g) && tabsOf(g) !== undefined);
}

export function isReferenceExport(json: unknown): boolean {
  if (looksLikeGroupList(json)) return true;
  return isObj(json) && (GROUP_KEYS.some((k) => looksLikeGroupList(json[k])) || Array.isArray(json.folders));
}

export function parseReferenceExport(json: unknown): ImportResult {
  const folders: ImportedFolder[] = [];
  const groups: ImportedGroup[] = [];
  let skipped = 0;
  const fid = tempIds('f');
  const gid = tempIds('g');
  const folderMap = new Map<string, string>(); // source id -> temp id

  const addGroup = (g: Obj, folderId: string | null) => {
    const { tabs, skipped: s } = looseTabs(tabsOf(g));
    skipped += s;
    if (!tabs.length) return;
    let folder = folderId;
    const ref = g.folderId ?? g.folder ?? g.parentId;
    if (folder === null && (typeof ref === 'string' || typeof ref === 'number')) folder = folderMap.get(String(ref)) ?? null;
    const note = cleanNote(g.note ?? g.notes ?? g.description);
    groups.push(
      compact({
        id: gid(),
        title: cleanText(pick(g, 'title', 'name', 'label')),
        folderId: folder,
        tabs,
        tagIds: [],
        createdAt: cleanTime(g.createdAt ?? g.created ?? g.date ?? g.timestamp),
        note: note || undefined,
        starred: flag(g.starred ?? g.favorite),
        locked: flag(g.locked ?? g.pinned),
      }),
    );
  };

  // Folders may be nested (children/folders/subfolders) or a flat list with parentId/parent refs.
  const rawFolders: Array<{ raw: Obj; folder: ImportedFolder }> = [];
  const walkFolders = (list: unknown, parentId: string | null, depth: number) => {
    if (depth > 64) return;
    for (const f of asArray(list)) {
      if (!isObj(f)) continue;
      const folder: ImportedFolder = { id: fid(), name: cleanText(pick(f, 'name', 'title', 'label')) || 'Folder', parentId };
      if (typeof f.id === 'string' || typeof f.id === 'number') folderMap.set(String(f.id), folder.id);
      folders.push(folder);
      rawFolders.push({ raw: f, folder });
      walkFolders(f.children ?? f.folders ?? f.subfolders, folder.id, depth + 1);
    }
  };
  const resolveParents = () => {
    for (const { raw, folder } of rawFolders) {
      const p = raw.parentId ?? raw.parent;
      const tmp = typeof p === 'string' || typeof p === 'number' ? folderMap.get(String(p)) : undefined;
      if (!folder.parentId && tmp && tmp !== folder.id) folder.parentId = tmp;
    }
  };

  if (isObj(json)) {
    walkFolders(json.folders, null, 0);
    resolveParents();
    // Groups nested in folders.
    const nested = (list: unknown, depth: number) => {
      if (depth > 64) return;
      for (const f of asArray(list)) {
        if (!isObj(f)) continue;
        const tmp = typeof f.id === 'string' || typeof f.id === 'number' ? (folderMap.get(String(f.id)) ?? null) : null;
        for (const k of GROUP_KEYS) if (Array.isArray(f[k])) for (const g of f[k] as unknown[]) if (isObj(g)) addGroup(g, tmp);
        nested(f.children ?? f.folders ?? f.subfolders, depth + 1);
      }
    };
    nested(json.folders, 0);
    for (const k of GROUP_KEYS) {
      if (looksLikeGroupList(json[k])) for (const g of json[k] as unknown[]) if (isObj(g)) addGroup(g, null);
    }
  } else {
    for (const g of asArray(json)) if (isObj(g)) addGroup(g, null);
  }
  return result('reference', groups, folders, [], skipped);
}

// ---------------- Session Buddy ----------------

export function isSessionBuddy(json: unknown): boolean {
  if (!isObj(json)) return false;
  if (Array.isArray(json.collections)) return json.collections.some((c) => isObj(c) && Array.isArray(c.folders));
  return Array.isArray(json.sessions) && json.sessions.some((s) => isObj(s) && Array.isArray(s.windows));
}

/** One group per collection (`collections[].folders[].links[]`) or per session (`sessions[].windows[].tabs[]`). */
export function parseSessionBuddy(json: Obj): ImportResult {
  const groups: ImportedGroup[] = [];
  const gid = tempIds('g');
  let skipped = 0;
  const add = (c: Obj, windows: unknown, tabKey: string) => {
    const tabs: ImportedTab[] = [];
    for (const w of asArray(windows)) {
      if (!isObj(w)) continue;
      for (const t of asArray(w[tabKey])) {
        const tab = isObj(t) ? makeTab(t.url, t.title, compact({ pinned: flag(t.pinned), favIconUrl: cleanUrl(t.favIconUrl) ?? undefined })) : null;
        if (tab) tabs.push(tab);
        else skipped++;
      }
    }
    if (!tabs.length) return;
    groups.push(
      compact({
        id: gid(),
        title: cleanText(pick(c, 'title', 'name')),
        folderId: null,
        tabs,
        tagIds: [],
        createdAt: cleanTime(c.created ?? c.createdAt ?? c.generated ?? c.date),
      }),
    );
  };
  for (const c of asArray(json.collections)) if (isObj(c)) add(c, c.folders, 'links');
  for (const s of asArray(json.sessions)) if (isObj(s)) add(s, s.windows, 'tabs');
  return result('session-buddy', groups, [], [], skipped);
}

// ---------------- Tab Session Manager ----------------

const isTsmSession = (s: unknown): s is Obj => isObj(s) && isObj(s.windows);

export function isTabSessionManager(json: unknown): boolean {
  return Array.isArray(json) ? json.some(isTsmSession) : isTsmSession(json);
}

/** Array of sessions with `windows: { [windowId]: { [tabId]: { url, title, index } } }`; one group per session. */
export function parseTabSessionManager(json: unknown): ImportResult {
  const groups: ImportedGroup[] = [];
  const tags: ImportedTag[] = [];
  const tagByName = new Map<string, string>();
  const gid = tempIds('g');
  const tid = tempIds('t');
  let skipped = 0;
  for (const s of Array.isArray(json) ? json : [json]) {
    if (!isTsmSession(s)) continue;
    const tabs: ImportedTab[] = [];
    for (const w of Object.values(s.windows as Obj)) {
      if (!isObj(w)) continue;
      const entries = Object.values(w).sort((a, b) => num(isObj(a) ? a.index : 0, 0) - num(isObj(b) ? b.index : 0, 0));
      for (const t of entries) {
        const tab = isObj(t) ? makeTab(t.url, t.title, compact({ pinned: flag(t.pinned), favIconUrl: cleanUrl(t.favIconUrl) ?? undefined })) : null;
        if (tab) tabs.push(tab);
        else skipped++;
      }
    }
    if (!tabs.length) continue;
    // User tags; TSM's internal tags start with "_" (e.g. "_auto", "_user").
    const tagIds: string[] = [];
    for (const name of asArray(s.tag)) {
      const clean = cleanText(name, 200);
      if (!clean || clean.startsWith('_')) continue;
      const key = clean.toLowerCase();
      if (!tagByName.has(key)) {
        const id = tid();
        tagByName.set(key, id);
        tags.push({ id, name: clean });
      }
      tagIds.push(tagByName.get(key) as string);
    }
    groups.push(
      compact({
        id: gid(),
        title: cleanText(s.name),
        folderId: null,
        tabs,
        tagIds: [...new Set(tagIds)],
        createdAt: cleanTime(s.date ?? s.lastEditedTime),
      }),
    );
  }
  return result('tab-session-manager', groups, [], tags, skipped);
}

// ---------------- Toby ----------------

const hasCards = (l: unknown) => isObj(l) && Array.isArray(l.cards);

export function isToby(json: unknown): boolean {
  if (!isObj(json)) return false;
  if (Array.isArray(json.lists) && json.lists.some(hasCards)) return true;
  return Array.isArray(json.groups) && json.groups.some((g) => isObj(g) && Array.isArray(g.lists));
}

/** `lists[].cards[]` (one group per list) or `groups[].lists[]` (each Toby group becomes a folder). */
export function parseToby(json: Obj): ImportResult {
  const groups: ImportedGroup[] = [];
  const folders: ImportedFolder[] = [];
  const gid = tempIds('g');
  const fid = tempIds('f');
  let skipped = 0;
  const addList = (l: unknown, folderId: string | null) => {
    if (!isObj(l)) return;
    const tabs: ImportedTab[] = [];
    for (const c of asArray(l.cards)) {
      const tab = isObj(c) ? makeTab(c.url, pick(c, 'customTitle', 'title')) : null;
      if (tab) tabs.push(tab);
      else skipped++;
    }
    if (!tabs.length) return;
    groups.push({ id: gid(), title: cleanText(pick(l, 'title', 'name')), folderId, tabs, tagIds: [] });
  };
  for (const l of asArray(json.lists)) addList(l, null);
  for (const g of asArray(json.groups)) {
    if (!isObj(g)) continue;
    const id = fid();
    folders.push({ id, name: cleanText(pick(g, 'name', 'title')) || 'Toby', parentId: null });
    for (const l of asArray(g.lists)) addList(l, id);
  }
  // Drop folders that ended up empty.
  const used = new Set(groups.map((g) => g.folderId));
  return result(
    'toby',
    groups,
    folders.filter((f) => used.has(f.id)),
    [],
    skipped,
  );
}
