/**
 * In-memory fake of the chrome.* APIs Tabula Rasa uses. Good enough for unit and component tests;
 * real-browser behaviour is covered by the Playwright e2e suite.
 */
type Listener<A extends unknown[]> = (...args: A) => unknown;

export class FakeEvent<A extends unknown[]> {
  listeners: Listener<A>[] = [];
  addListener(l: Listener<A>) {
    this.listeners.push(l);
  }
  removeListener(l: Listener<A>) {
    this.listeners = this.listeners.filter((x) => x !== l);
  }
  hasListener(l: Listener<A>) {
    return this.listeners.includes(l);
  }
  async fire(...args: A) {
    const out: unknown[] = [];
    for (const l of [...this.listeners]) out.push(await l(...args));
    return out;
  }
}

/**
 * A native messaging port as the extension sees it, with helpers that play the host's side: `_fromHost` delivers a
 * message, `_hostDisconnect` closes the port from the host's end with Chrome's error message, if any, set on
 * `runtime.lastError` while the disconnect listeners run, as Chrome does.
 */
export class FakeNativePort {
  readonly onMessage = new FakeEvent<[unknown, FakeNativePort]>();
  readonly onDisconnect = new FakeEvent<[FakeNativePort]>();
  /** Messages the extension posted, as JSON copies. */
  readonly sent: unknown[] = [];
  connected = true;
  constructor(
    readonly name: string,
    private readonly runtime: { lastError: undefined | { message: string } },
  ) {}
  postMessage(message: unknown) {
    if (!this.connected) throw new Error('Attempting to use a disconnected port object');
    this.sent.push(JSON.parse(JSON.stringify(message)));
  }
  disconnect() {
    this.connected = false;
  }
  _fromHost(message: unknown) {
    return this.onMessage.fire(JSON.parse(JSON.stringify(message)), this);
  }
  async _hostDisconnect(error?: string) {
    if (!this.connected) return;
    this.connected = false;
    this.runtime.lastError = error === undefined ? undefined : { message: error };
    try {
      await this.onDisconnect.fire(this);
    } finally {
      this.runtime.lastError = undefined;
    }
  }
}

const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * A copy of a value as Chrome's storage keeps it. Chrome stores values as its own dictionaries, which keep their keys
 * in sorted order, so an object reads back with its keys sorted rather than in the order it was written. Code that
 * compares what it wrote with what it reads back has to allow for that, and a test opts in with `sortKeys`.
 */
const stored = <T,>(v: T, sortKeys: boolean): T =>
  v === undefined || !sortKeys
    ? clone(v)
    : JSON.parse(
        JSON.stringify(v, (_k, x: unknown) =>
          x && typeof x === 'object' && !Array.isArray(x)
            ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
            : x,
        ),
      );

export class FakeStorageArea {
  data: Record<string, unknown> = {};
  failNextSet = 0;
  /** Store objects with their keys sorted, as real Chrome does (see `stored`). */
  sortKeys = false;
  constructor(
    private area: string,
    private onChanged: FakeEvent<[Record<string, chrome.storage.StorageChange>, string]>,
  ) {}
  async get(keys?: string | string[] | Record<string, unknown> | null) {
    if (keys === null || keys === undefined) return clone(this.data);
    const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const out: Record<string, unknown> = {};
    for (const k of list) {
      if (k in this.data) out[k] = clone(this.data[k]);
      else if (!Array.isArray(keys) && typeof keys === 'object' && keys) out[k] = (keys as Record<string, unknown>)[k];
    }
    return out;
  }
  async set(items: Record<string, unknown>) {
    if (this.failNextSet > 0) {
      this.failNextSet--;
      throw new Error('QUOTA_BYTES quota exceeded (fake)');
    }
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const [k, v] of Object.entries(items)) {
      changes[k] = { oldValue: clone(this.data[k]), newValue: stored(v, this.sortKeys) };
      this.data[k] = stored(v, this.sortKeys);
    }
    queueMicrotask(() => void this.onChanged.fire(changes, this.area));
  }
  async remove(keys: string | string[]) {
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const k of typeof keys === 'string' ? [keys] : keys) {
      if (k in this.data) {
        changes[k] = { oldValue: clone(this.data[k]) };
        delete this.data[k];
      }
    }
    if (Object.keys(changes).length) queueMicrotask(() => void this.onChanged.fire(changes, this.area));
  }
  async clear() {
    this.data = {};
  }
  async getBytesInUse() {
    return JSON.stringify(this.data).length;
  }
}

export type FakeTab = chrome.tabs.Tab;

interface FakeDownload {
  id: number;
  filename: string;
  url: string;
  startTime: number;
  exists: boolean;
  erased: boolean;
}

export function createChromeFake() {
  const onChanged = new FakeEvent<[Record<string, chrome.storage.StorageChange>, string]>();
  let nextTabId = 100;
  let nextWindowId = 1;
  let nextGroupId = 500;
  const tabs: FakeTab[] = [];
  const windows: { id: number; focused: boolean; type: string }[] = [];
  const groups: { id: number; title: string; color: string; windowId: number; collapsed: boolean }[] = [];
  const bookmarks: { id: string; parentId?: string; title: string; url?: string }[] = [
    { id: '0', title: '' },
    { id: '1', parentId: '0', title: 'Bookmarks bar' },
    { id: '2', parentId: '0', title: 'Other bookmarks' },
  ];
  let nextBookmarkId = 10;
  const tabEvents = {
    onCreated: new FakeEvent<[chrome.tabs.Tab]>(),
    onUpdated: new FakeEvent<[number, Record<string, unknown>, chrome.tabs.Tab]>(),
    onRemoved: new FakeEvent<[number, { windowId: number; isWindowClosing: boolean }]>(),
    onActivated: new FakeEvent<[{ tabId: number; windowId: number }]>(),
    onMoved: new FakeEvent<[number, unknown]>(),
    onAttached: new FakeEvent<[number, unknown]>(),
    onDetached: new FakeEvent<[number, unknown]>(),
  };

  function reindex(windowId: number) {
    tabs
      .filter((t) => t.windowId === windowId)
      .sort((a, b) => a.index - b.index)
      .forEach((t, i) => (t.index = i));
  }

  /**
   * Mirrors what Chrome refuses from the tabs and windows APIs: javascript: URLs, chrome-untrusted and devtools pages,
   * Chrome's debug pages, and file:// links while "Allow access to file URLs" is off.
   */
  function refusedByChrome(url: string | undefined): boolean {
    if (!url) return false;
    const u = url.toLowerCase();
    if (/^(javascript|chrome-untrusted|devtools):/.test(u)) return true;
    if (u.startsWith('file:')) return !api._fileAccess;
    const debug = /^chrome:\/\/([^/?#]*)/.exec(u)?.[1];
    return !!debug && ['crash', 'hang', 'kill', 'quit', 'restart', 'inducebrowsercrashforrealz', 'memory-exhaust'].includes(debug);
  }

  const api = {
    /** Test helper: whether "Allow access to file URLs" is on for the extension. */
    _fileAccess: false,
    /** Test helper: whether "Allow in incognito" is on for the extension. */
    _incognitoAccess: false,
    /** Test helper: what `notifications.getPermissionLevel` answers. */
    _notificationPermission: 'granted' as 'granted' | 'denied',
    /** Test helper: ids passed to `notifications.clear`, oldest first. */
    _clearedNotifications: [] as string[],
    _tabs: tabs,
    _windows: windows,
    _groups: groups,
    _bookmarks: bookmarks,
    _downloads: [] as { filename: string; url: string; id?: number; startTime?: number; exists?: boolean; erased?: boolean }[],
    _notifications: [] as { id: string; opts: unknown }[],
    _contextMenus: [] as chrome.contextMenus.CreateProperties[],
    /** Every native port the extension opened, oldest first. */
    _nativePorts: [] as FakeNativePort[],
    _clipboard: '',
    /** Test helper: open a window with the given tabs. */
    _openWindow(specs: Partial<FakeTab>[], focused = true): number {
      const id = nextWindowId++;
      if (focused) windows.forEach((w) => (w.focused = false));
      windows.push({ id, focused, type: 'normal' });
      specs.forEach((s, i) => {
        const tab = {
          id: nextTabId++,
          windowId: id,
          index: i,
          url: 'https://example.com/' + i,
          title: 'Tab ' + i,
          pinned: false,
          highlighted: false,
          active: i === 0,
          incognito: false,
          selected: false,
          discarded: false,
          autoDiscardable: true,
          groupId: -1,
          frozen: false,
          ...s,
        } as FakeTab;
        tabs.push(tab);
      });
      return id;
    },
    _addNativeGroup(windowId: number, tabIds: number[], title: string, color: string) {
      const id = nextGroupId++;
      groups.push({ id, title, color, windowId, collapsed: false });
      for (const t of tabs) if (tabIds.includes(t.id!)) t.groupId = id;
      return id;
    },
    storage: {
      local: new FakeStorageArea('local', onChanged),
      sync: Object.assign(new FakeStorageArea('sync', onChanged), { QUOTA_BYTES: 102400, QUOTA_BYTES_PER_ITEM: 8192 }),
      session: new FakeStorageArea('session', onChanged),
      onChanged,
    },
    extension: {
      isAllowedFileSchemeAccess: async () => api._fileAccess,
      isAllowedIncognitoAccess: async () => api._incognitoAccess,
    },
    runtime: {
      id: 'fakeextensionid',
      lastError: undefined as undefined | { message: string },
      getURL: (p: string) => `chrome-extension://fakeextensionid/${p.replace(/^\//, '')}`,
      getManifest: () => ({ version: '0.1.0', name: 'Tabula Rasa' }),
      sendMessage: async (_msg: unknown) => undefined,
      onMessage: new FakeEvent<[unknown, unknown, (r: unknown) => void]>(),
      onInstalled: new FakeEvent<[{ reason: string; previousVersion?: string }]>(),
      onStartup: new FakeEvent<[]>(),
      openOptionsPage: async () => undefined,
      /** Opens a fake native port; tests find it in `_nativePorts` and answer as the host. */
      connectNative(name: string) {
        const port = new FakeNativePort(name, api.runtime);
        api._nativePorts.push(port);
        return port as unknown as chrome.runtime.Port;
      },
    },
    tabs: {
      ...tabEvents,
      TAB_ID_NONE: -1,
      async query(q: chrome.tabs.QueryInfo = {}) {
        const focusedWin = windows.find((w) => w.focused)?.id;
        return tabs
          .filter((t) => {
            if (q.currentWindow || q.lastFocusedWindow) if (t.windowId !== focusedWin) return false;
            if (q.windowId !== undefined && t.windowId !== q.windowId) return false;
            if (q.active !== undefined && t.active !== q.active) return false;
            if (q.highlighted !== undefined && t.highlighted !== q.highlighted) return false;
            if (q.pinned !== undefined && t.pinned !== q.pinned) return false;
            if (q.url !== undefined) {
              const urls = Array.isArray(q.url) ? q.url : [q.url];
              if (!urls.some((u) => (t.url ?? '').startsWith(u.replace(/\*.*$/, '')))) return false;
            }
            return true;
          })
          .sort((a, b) => a.windowId - b.windowId || a.index - b.index)
          .map(clone);
      },
      async get(id: number) {
        const t = tabs.find((x) => x.id === id);
        if (!t) throw new Error('No tab with id ' + id);
        return clone(t);
      },
      async create(p: chrome.tabs.CreateProperties) {
        if (refusedByChrome(p.url)) throw new Error('Cannot navigate to ' + p.url);
        const windowId = p.windowId ?? windows.find((w) => w.focused)?.id ?? api._openWindow([], true);
        const tab = {
          id: nextTabId++,
          windowId,
          index: p.index ?? tabs.filter((t) => t.windowId === windowId).length,
          url: p.url ?? 'chrome://newtab/',
          title: p.url ?? 'New Tab',
          pinned: !!p.pinned,
          active: p.active !== false,
          highlighted: false,
          incognito: false,
          selected: false,
          discarded: false,
          autoDiscardable: true,
          groupId: -1,
          frozen: false,
        } as FakeTab;
        tabs.push(tab);
        void tabEvents.onCreated.fire(clone(tab));
        return clone(tab);
      },
      async update(id: number, p: chrome.tabs.UpdateProperties) {
        const t = tabs.find((x) => x.id === id);
        if (!t) throw new Error('No tab');
        if (refusedByChrome(p.url)) throw new Error('Cannot navigate to ' + p.url);
        Object.assign(t, p);
        return clone(t);
      },
      async remove(ids: number | number[]) {
        for (const id of Array.isArray(ids) ? ids : [ids]) {
          const i = tabs.findIndex((t) => t.id === id);
          if (i < 0) continue;
          const [t] = tabs.splice(i, 1);
          reindex(t.windowId);
          const windowClosing = !tabs.some((x) => x.windowId === t.windowId);
          if (windowClosing) {
            const wi = windows.findIndex((w) => w.id === t.windowId);
            if (wi >= 0) windows.splice(wi, 1);
          }
          await tabEvents.onRemoved.fire(id, { windowId: t.windowId, isWindowClosing: windowClosing });
        }
      },
      async group(opts: { tabIds: number | number[]; groupId?: number; createProperties?: { windowId?: number } }) {
        const ids = Array.isArray(opts.tabIds) ? opts.tabIds : [opts.tabIds];
        const first = tabs.find((t) => t.id === ids[0]);
        const gid = opts.groupId ?? nextGroupId++;
        if (opts.groupId === undefined) groups.push({ id: gid, title: '', color: 'grey', windowId: first?.windowId ?? 1, collapsed: false });
        for (const t of tabs) if (ids.includes(t.id!)) t.groupId = gid;
        return gid;
      },
      async ungroup(ids: number | number[]) {
        for (const t of tabs) if ((Array.isArray(ids) ? ids : [ids]).includes(t.id!)) t.groupId = -1;
      },
      async highlight() {
        return {};
      },
      async move() {
        return [];
      },
      async discard() {
        return undefined;
      },
    },
    windows: {
      WINDOW_ID_CURRENT: -2,
      WINDOW_ID_NONE: -1,
      onCreated: new FakeEvent<[unknown]>(),
      onRemoved: new FakeEvent<[number]>(),
      onFocusChanged: new FakeEvent<[number]>(),
      async getAll(opts: { populate?: boolean } = {}) {
        return windows.map((w) => ({
          ...w,
          tabs: opts.populate ? tabs.filter((t) => t.windowId === w.id).sort((a, b) => a.index - b.index).map(clone) : undefined,
        }));
      },
      async getCurrent() {
        return windows.find((w) => w.focused) ?? windows[0];
      },
      async getLastFocused() {
        return windows.find((w) => w.focused) ?? windows[0];
      },
      async create(p: { url?: string | string[]; focused?: boolean } = {}) {
        const urls = p.url === undefined ? [] : Array.isArray(p.url) ? p.url : [p.url];
        if (urls.some(refusedByChrome)) throw new Error('Cannot navigate to ' + urls.find(refusedByChrome));
        const id = api._openWindow(
          urls.map((u) => ({ url: u, title: u })),
          p.focused !== false,
        );
        return { id, focused: p.focused !== false, tabs: tabs.filter((t) => t.windowId === id).map(clone) };
      },
      async update(id: number, p: { focused?: boolean }) {
        if (p.focused) windows.forEach((w) => (w.focused = w.id === id));
        return windows.find((w) => w.id === id);
      },
    },
    tabGroups: {
      TAB_GROUP_ID_NONE: -1,
      onCreated: new FakeEvent<[unknown]>(),
      onUpdated: new FakeEvent<[unknown]>(),
      onRemoved: new FakeEvent<[unknown]>(),
      async get(id: number) {
        const g = groups.find((x) => x.id === id);
        if (!g) throw new Error('No group');
        return clone(g);
      },
      async query(q: { windowId?: number } = {}) {
        return groups.filter((g) => q.windowId === undefined || g.windowId === q.windowId).map(clone);
      },
      async update(id: number, p: { title?: string; color?: string; collapsed?: boolean }) {
        const g = groups.find((x) => x.id === id);
        if (g) Object.assign(g, p);
        return clone(g);
      },
    },
    contextMenus: {
      onClicked: new FakeEvent<[chrome.contextMenus.OnClickData, chrome.tabs.Tab | undefined]>(),
      create(p: chrome.contextMenus.CreateProperties) {
        api._contextMenus.push(p);
        return p.id;
      },
      async removeAll() {
        api._contextMenus.length = 0;
      },
      async update() {},
    },
    commands: {
      onCommand: new FakeEvent<[string, chrome.tabs.Tab | undefined]>(),
      async getAll() {
        return [
          { name: 'save-all', shortcut: 'Ctrl+Shift+1', description: 'Save all tabs' },
          { name: 'open-side-panel', shortcut: 'Ctrl+Shift+2', description: 'Open side panel' },
        ];
      },
    },
    action: {
      onClicked: new FakeEvent<[chrome.tabs.Tab]>(),
      _popup: '',
      async setPopup(p: { popup: string }) {
        api.action._popup = p.popup;
      },
      /** Last badge text and tooltip the extension set. */
      _badge: { text: '', title: '' },
      async setBadgeText(d: { text: string }) {
        api.action._badge.text = d.text;
      },
      async setTitle(d: { title: string }) {
        api.action._badge.title = d.title;
      },
      async setBadgeBackgroundColor() {},
    },
    sidePanel: {
      async open() {},
      async setPanelBehavior() {},
      async setOptions() {},
    },
    notifications: {
      onButtonClicked: new FakeEvent<[string, number]>(),
      onClicked: new FakeEvent<[string]>(),
      async create(id: string, opts: unknown) {
        api._notifications.push({ id, opts });
        return id;
      },
      async clear(id: string) {
        api._clearedNotifications.push(id);
        return true;
      },
      async getPermissionLevel() {
        return api._notificationPermission;
      },
    },
    alarms: {
      _alarms: {} as Record<string, chrome.alarms.AlarmCreateInfo>,
      onAlarm: new FakeEvent<[chrome.alarms.Alarm]>(),
      async create(name: string, info: chrome.alarms.AlarmCreateInfo) {
        api.alarms._alarms[name] = info;
      },
      async clear(name: string) {
        delete api.alarms._alarms[name];
        return true;
      },
      async get(name: string) {
        return api.alarms._alarms[name] ? { name, ...api.alarms._alarms[name] } : undefined;
      },
    },
    omnibox: {
      onInputChanged: new FakeEvent<[string, (s: chrome.omnibox.SuggestResult[]) => void]>(),
      onInputEntered: new FakeEvent<[string, string]>(),
      setDefaultSuggestion() {},
    },
    permissions: {
      _granted: new Set<string>(),
      async contains(p: { permissions?: string[] }) {
        return (p.permissions ?? []).every((x) => api.permissions._granted.has(x));
      },
      async request(p: { permissions?: string[] }) {
        for (const x of p.permissions ?? []) api.permissions._granted.add(x);
        return true;
      },
      async remove(p: { permissions?: string[] }) {
        for (const x of p.permissions ?? []) api.permissions._granted.delete(x);
        return true;
      },
    },
    bookmarks: {
      async get(idOrIds: string | string[]) {
        const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
        return ids.map((id) => {
          const b = bookmarks.find((x) => x.id === id);
          if (!b) throw new Error("Can't find bookmark for id.");
          return clone(b);
        });
      },
      async search(q: { title?: string }) {
        return bookmarks.filter((b) => b.title === q.title).map(clone);
      },
      async getChildren(id: string) {
        return bookmarks.filter((b) => b.parentId === id).map(clone);
      },
      async create(p: { parentId?: string; title?: string; url?: string }) {
        const b = { id: String(nextBookmarkId++), parentId: p.parentId ?? '2', title: p.title ?? '', url: p.url };
        bookmarks.push(b);
        return clone(b);
      },
      async removeTree(id: string) {
        const doomed = new Set([id]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const b of bookmarks) if (b.parentId && doomed.has(b.parentId) && !doomed.has(b.id)) { doomed.add(b.id); grew = true; }
        }
        for (let i = bookmarks.length - 1; i >= 0; i--) if (doomed.has(bookmarks[i].id)) bookmarks.splice(i, 1);
      },
    },
    downloads: {
      /** Entries carry id, startTime (ms) and exists in addition to the download options. */
      async download(p: { filename: string; url: string }) {
        const id = api._downloads.length + 1;
        api._downloads.push({ ...p, id, startTime: Date.now() + id / 1000, exists: true, erased: false } as (typeof api._downloads)[number]);
        return id;
      },
      async search(q: { filenameRegex?: string; orderBy?: string[] } = {}) {
        const re = q.filenameRegex ? new RegExp(q.filenameRegex) : null;
        const items = (api._downloads as FakeDownload[])
          .filter((d) => !d.erased && (!re || re.test(d.filename)))
          .map((d) => ({ id: d.id, filename: d.filename, startTime: new Date(d.startTime).toISOString(), exists: d.exists }));
        if (q.orderBy?.[0] === '-startTime') items.reverse();
        return items;
      },
      async removeFile(id: number) {
        const d = (api._downloads as FakeDownload[]).find((x) => x.id === id);
        if (!d || !d.exists) throw new Error('Download file already deleted');
        d.exists = false;
      },
      async erase(q: { id?: number }) {
        const out: number[] = [];
        for (const d of api._downloads as FakeDownload[]) if (q.id === undefined || d.id === q.id) { d.erased = true; out.push(d.id); }
        return out;
      },
    },
    i18n: {
      getMessage: (_key: string) => '',
      getUILanguage: () => 'en-US',
    },
  };
  return api;
}

export type ChromeFake = ReturnType<typeof createChromeFake>;

export function installChromeFake(): ChromeFake {
  const fake = createChromeFake();
  (globalThis as unknown as { chrome: unknown }).chrome = fake;
  return fake;
}
