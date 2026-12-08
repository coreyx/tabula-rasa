/**
 * Store: loads the library from chrome.storage.local, applies pure operations, writes only changed keys,
 * keeps a persisted undo/redo history, and stays in sync with other extension pages via storage.onChanged.
 */
import { canonicalJson } from './json';
import { emptyState, migrate, needsMigration, repairState, validateState, type Group, type Id, type LibraryState } from './model';

export const CORE_KEY = 'core';
export const UNDO_KEY = 'undo';
export const GROUP_PREFIX = 'g:';
export const groupKey = (id: Id) => GROUP_PREFIX + id;

const MAX_UNDO = 50;
const MAX_UNDO_BYTES = 5_000_000;

export type KeyValues = Record<string, unknown>;

export interface UndoEntry {
  label: string;
  at: number;
  /** Value of each touched key before the change (null = key absent). */
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  /** Marks the entry as one agent change (its change id), so the agent can undo only its own newest change. */
  tag?: string;
}

interface UndoState {
  past: UndoEntry[];
  future: UndoEntry[];
}

export interface StorageLike {
  get(keys: string | string[] | null): Promise<KeyValues>;
  set(items: KeyValues): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface StoreEvent {
  type: 'change' | 'undo' | 'redo' | 'error' | 'external';
  label?: string;
  error?: unknown;
}

interface CoreRecord {
  version: number;
  folders: LibraryState['folders'];
  tags: LibraryState['tags'];
  deletedDefaultTags: Id[];
}

export function stateToKeys(state: LibraryState): KeyValues {
  const out: KeyValues = {
    [CORE_KEY]: {
      version: state.version,
      folders: state.folders,
      tags: state.tags,
      deletedDefaultTags: state.deletedDefaultTags,
    } satisfies CoreRecord,
  };
  for (const g of Object.values(state.groups)) out[groupKey(g.id)] = g;
  return out;
}

export function keysToState(raw: KeyValues): LibraryState | null {
  const core = raw[CORE_KEY] as CoreRecord | undefined;
  if (!core) return null;
  const groups: Record<Id, Group> = {};
  for (const [k, v] of Object.entries(raw)) if (k.startsWith(GROUP_PREFIX) && v) groups[k.slice(GROUP_PREFIX.length)] = v as Group;
  return {
    version: core.version,
    folders: core.folders ?? {},
    tags: core.tags ?? {},
    deletedDefaultTags: core.deletedDefaultTags ?? [],
    groups,
  };
}

/** The state after writing `values` (null removes a key) over `state`'s keys, as undo and redo do. */
export function withKeys(state: LibraryState, values: KeyValues): LibraryState {
  const raw: KeyValues = { ...stateToKeys(state) };
  for (const [k, v] of Object.entries(values)) {
    if (v === null || v === undefined) delete raw[k];
    else raw[k] = v;
  }
  return keysToState(raw) ?? emptyState();
}

/** Keys whose values differ between two states (by reference, since ops are immutable). */
export function diffStates(prev: LibraryState, next: LibraryState): { before: KeyValues; after: KeyValues } {
  const before: KeyValues = {};
  const after: KeyValues = {};
  if (
    prev.folders !== next.folders ||
    prev.tags !== next.tags ||
    prev.version !== next.version ||
    prev.deletedDefaultTags !== next.deletedDefaultTags
  ) {
    before[CORE_KEY] = stateToKeys({ ...prev, groups: {} })[CORE_KEY];
    after[CORE_KEY] = stateToKeys({ ...next, groups: {} })[CORE_KEY];
  }
  if (prev.groups !== next.groups) {
    for (const [id, g] of Object.entries(next.groups)) {
      if (prev.groups[id] !== g) {
        before[groupKey(id)] = prev.groups[id] ?? null;
        after[groupKey(id)] = g;
      }
    }
    for (const id of Object.keys(prev.groups)) {
      if (!(id in next.groups)) {
        before[groupKey(id)] = prev.groups[id];
        after[groupKey(id)] = null;
      }
    }
  }
  return { before, after };
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 50 * 2 ** i));
    }
  }
  throw last;
}

export function chromeLocal(): StorageLike {
  return chrome.storage.local as unknown as StorageLike;
}

/**
 * The store as seen from inside {@link Store.exclusive}: the same operations, run directly instead of being queued,
 * so a caller can read, decide and write as one step that nothing else interleaves with. Only valid until the
 * callback's promise settles.
 */
export interface StoreTx {
  getState(): LibraryState;
  revision(): string;
  lastUndoTag(): string | undefined;
  /** The newest undo entry, which {@link StoreTx.undo} would revert. */
  peekUndo(): UndoEntry | undefined;
  refresh(): Promise<boolean>;
  apply(label: string, fn: (s: LibraryState) => LibraryState, opts?: ApplyOptions): Promise<LibraryState>;
  undo(): Promise<string | undefined>;
  /**
   * Puts the library back to `raw` (the library keys of a snapshot): writes every key in it, removes `removeKeys`,
   * drops undo entries tagged `tag`, and adopts the result in memory. Rejects, changing nothing in memory, if the
   * write fails.
   */
  rollback(raw: KeyValues, removeKeys: string[], tag?: string): Promise<void>;
}

/** Options for {@link Store.apply}. */
export interface ApplyOptions {
  /** False for changes that shouldn't appear on the undo stack. */
  undoable?: boolean;
  /** Tag for the undo entry, so the change can be recognised later (an agent change id). */
  tag?: string;
}

export interface StoreOptions {
  storage?: StorageLike;
  /** Called with the raw data before a schema migration so a snapshot can be taken. */
  onBeforeMigrate?: (raw: KeyValues) => Promise<void>;
  /** Subscribe to storage changes; defaults to chrome.storage.onChanged for the local area. */
  listen?: (cb: (changes: Record<string, { newValue?: unknown }>) => void) => () => void;
}

export class Store {
  private state: LibraryState = emptyState();
  private undoState: UndoState = { past: [], future: [] };
  private listeners = new Set<(e: StoreEvent) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private loaded = false;
  private unlisten?: () => void;
  /**
   * JSON of values this store wrote, per key, so storage.onChanged echoes of our own writes are ignored even if late.
   * Chrome's echo has its keys sorted, not in the order written, so this and every other compare of memory with storage
   * uses canonicalJson.
   */
  private ownWrites = new Map<string, string[]>();
  /** Random per store instance (one per service-worker start), so revisions from before a restart never match. */
  private readonly bootId = Math.random().toString(36).slice(2, 10);
  /** Rises on every change this store makes or sees; see {@link Store.revision}. */
  private counter = 0;
  /** Set when stored data failed validation; the UI offers recovery. */
  corrupt: { errors: string[]; raw: KeyValues } | null = null;
  readonly storage: StorageLike;
  private opts: StoreOptions;

  constructor(opts: StoreOptions = {}) {
    this.opts = opts;
    this.storage = opts.storage ?? chromeLocal();
  }

  get isLoaded() {
    return this.loaded;
  }

  getState(): LibraryState {
    return this.state;
  }

  canUndo() {
    return this.undoState.past.length > 0;
  }
  canRedo() {
    return this.undoState.future.length > 0;
  }
  lastUndoLabel() {
    return this.undoState.past.at(-1)?.label;
  }
  lastRedoLabel() {
    return this.undoState.future.at(-1)?.label;
  }
  /** The tag of the newest undo entry, if it has one: the change id of an agent change that nothing has followed. */
  lastUndoTag() {
    return this.undoState.past.at(-1)?.tag;
  }

  /**
   * An opaque string that changes whenever the library changes, by this store or by another page. Agents send it
   * back with a batch, and a mismatch means the library moved on since they read it (REQ-10.0.3).
   */
  revision(): string {
    return `${this.bootId}.${this.counter}`;
  }

  subscribe(cb: (e: StoreEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(e: StoreEvent) {
    for (const l of this.listeners) l(e);
  }

  async load(): Promise<LibraryState> {
    const raw = await this.storage.get(null);
    let state = keysToState(raw);
    if (!state) {
      state = emptyState();
      await this.storage.set(stateToKeys(state));
    } else {
      if (needsMigration(state)) {
        await this.opts.onBeforeMigrate?.(raw);
        state = migrate(state as unknown as Record<string, unknown>);
        await this.storage.set(stateToKeys(state));
      }
      const v = validateState(state);
      if (!v.ok) {
        // Never overwrite bad data: keep a copy and work on the valid subset in memory only.
        this.corrupt = { errors: v.errors, raw };
        state = salvage(state);
      } else {
        state = repairState(state);
      }
    }
    const undo = raw[UNDO_KEY] as UndoState | undefined;
    if (undo && Array.isArray(undo.past) && Array.isArray(undo.future)) this.undoState = undo;
    this.state = state;
    this.loaded = true;
    this.startListening();
    this.emit({ type: 'external' });
    return state;
  }

  private startListening() {
    if (this.unlisten) return;
    const listen =
      this.opts.listen ??
      ((cb) => {
        const fn = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
          if (area === 'local') cb(changes);
        };
        chrome.storage.onChanged.addListener(fn);
        return () => chrome.storage.onChanged.removeListener(fn);
      });
    this.unlisten = listen((changes) => this.onExternalChange(changes));
  }

  dispose() {
    this.unlisten?.();
    this.unlisten = undefined;
    this.listeners.clear();
  }

  /** Applies storage changes made by another context (or echoes of our own writes, which are no-ops). */
  onExternalChange(changes: Record<string, { newValue?: unknown }>) {
    let next = this.state;
    let groups: Record<Id, Group> | null = null;
    let touched = false;
    for (const [key, change] of Object.entries(changes)) {
      if (this.isOwnEcho(key, change.newValue)) continue;
      if (key === CORE_KEY && change.newValue) {
        const core = change.newValue as CoreRecord;
        if (canonicalJson(core) !== canonicalJson(stateToKeys({ ...this.state, groups: {} })[CORE_KEY])) {
          next = { ...next, version: core.version, folders: core.folders, tags: core.tags, deletedDefaultTags: core.deletedDefaultTags ?? [] };
          touched = true;
        }
      } else if (key.startsWith(GROUP_PREFIX)) {
        const id = key.slice(GROUP_PREFIX.length);
        const cur = this.state.groups[id];
        const nv = change.newValue as Group | undefined;
        if (nv === undefined && !cur) continue;
        if (nv && cur && canonicalJson(nv) === canonicalJson(cur)) continue;
        groups ??= { ...next.groups };
        if (nv) groups[id] = nv;
        else delete groups[id];
        touched = true;
      } else if (key === UNDO_KEY && change.newValue) {
        this.undoState = change.newValue as UndoState;
      }
    }
    if (groups) next = { ...next, groups };
    if (touched) {
      this.state = next;
      this.counter++;
      this.emit({ type: 'external' });
    }
  }

  /**
   * Re-reads the library keys from storage and adopts them if they differ from memory. Another page's write reaches
   * this store through storage.onChanged, which can arrive late; an agent change refreshes first so it never works
   * from a state the user has already changed (REQ-10.0.2). Resolves true when the state changed.
   */
  refresh(): Promise<boolean> {
    return this.enqueue(() => this.doRefresh());
  }

  /** Runs `fn` with exclusive use of the store: no other queued change starts until it settles. */
  exclusive<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T> {
    const tx: StoreTx = {
      getState: () => this.state,
      revision: () => this.revision(),
      lastUndoTag: () => this.lastUndoTag(),
      peekUndo: () => this.undoState.past.at(-1),
      refresh: () => this.doRefresh(),
      apply: (label, f, opts) => this.doApply(label, f, opts),
      undo: () => this.doUndo(),
      rollback: (raw, removeKeys, tag) => this.doRollback(raw, removeKeys, tag),
    };
    return this.enqueue(() => fn(tx));
  }

  private async doRefresh(): Promise<boolean> {
    const raw = await this.storage.get(null);
    const stored = keysToState(raw);
    if (!stored) return false;
    const cur = this.state;
    const curCore = canonicalJson(stateToKeys({ ...cur, groups: {} })[CORE_KEY]);
    const coreChanged = canonicalJson(stateToKeys({ ...stored, groups: {} })[CORE_KEY]) !== curCore;
    // Keep unchanged group objects so later diffs (which compare by reference) only see real changes.
    const groups: Record<Id, Group> = {};
    let groupsChanged = Object.keys(stored.groups).length !== Object.keys(cur.groups).length;
    for (const [id, g] of Object.entries(stored.groups)) {
      const mine = cur.groups[id];
      if (mine && canonicalJson(mine) === canonicalJson(g)) groups[id] = mine;
      else {
        groups[id] = g;
        groupsChanged = true;
      }
    }
    // A dashboard's edit also adds to the shared undo stack; adopt it so "is this still the newest change?" is current.
    const undo = raw[UNDO_KEY] as UndoState | undefined;
    if (undo && Array.isArray(undo.past) && Array.isArray(undo.future)) this.undoState = undo;
    if (!coreChanged && !groupsChanged) return false;
    this.state = {
      version: coreChanged ? stored.version : cur.version,
      folders: coreChanged ? stored.folders : cur.folders,
      tags: coreChanged ? stored.tags : cur.tags,
      deletedDefaultTags: coreChanged ? stored.deletedDefaultTags : cur.deletedDefaultTags,
      groups: groupsChanged ? groups : cur.groups,
    };
    this.counter++;
    this.emit({ type: 'external' });
    return true;
  }

  private async doRollback(raw: KeyValues, removeKeys: string[], tag?: string): Promise<void> {
    const values: KeyValues = {};
    for (const k of removeKeys) values[k] = null;
    for (const [k, v] of Object.entries(raw)) if (k === CORE_KEY || k.startsWith(GROUP_PREFIX)) values[k] = v;
    const undo = tag
      ? { past: this.undoState.past.filter((e) => e.tag !== tag), future: this.undoState.future.filter((e) => e.tag !== tag) }
      : this.undoState;
    await this.write(values, { [UNDO_KEY]: undo });
    this.state = repairState(keysToState(raw) ?? emptyState());
    this.undoState = undo;
    this.counter++;
    this.emit({ type: 'external' });
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async write(after: KeyValues, extra: KeyValues = {}) {
    const set: KeyValues = { ...extra };
    const remove: string[] = [];
    for (const [k, v] of Object.entries(after)) {
      if (v === null || v === undefined) remove.push(k);
      else set[k] = v;
    }
    for (const [k, v] of Object.entries(set)) this.noteOwnWrite(k, v);
    for (const k of remove) this.noteOwnWrite(k, null);
    if (Object.keys(set).length) await withRetry(() => this.storage.set(set));
    if (remove.length) await withRetry(() => this.storage.remove(remove));
  }

  private noteOwnWrite(key: string, value: unknown) {
    const list = this.ownWrites.get(key) ?? [];
    list.push(canonicalJson(value ?? null));
    if (list.length > 20) list.shift();
    this.ownWrites.set(key, list);
  }

  /** True (and forgets it) if this change is an echo of one of our own writes. */
  private isOwnEcho(key: string, value: unknown): boolean {
    const list = this.ownWrites.get(key);
    if (!list) return false;
    const i = list.indexOf(canonicalJson(value ?? null));
    if (i < 0) return false;
    list.splice(0, i + 1);
    if (!list.length) this.ownWrites.delete(key);
    return true;
  }

  private trimUndo(u: UndoState): UndoState {
    let past = u.past.slice(-MAX_UNDO);
    while (past.length > 1 && JSON.stringify(past).length > MAX_UNDO_BYTES) past = past.slice(1);
    const future = u.future.slice(-MAX_UNDO);
    return { past, future };
  }

  /**
   * Applies `fn` to the current state, persists the changed keys and records an undo entry.
   * Resolves once the write is confirmed; rejects (leaving state unchanged) if it fails.
   */
  apply(label: string, fn: (s: LibraryState) => LibraryState, opts: ApplyOptions = {}): Promise<LibraryState> {
    return this.enqueue(() => this.doApply(label, fn, opts));
  }

  private async doApply(label: string, fn: (s: LibraryState) => LibraryState, opts: ApplyOptions = {}): Promise<LibraryState> {
    const prev = this.state;
    const next = fn(prev);
    if (next === prev) return prev;
    const { before, after } = diffStates(prev, next);
    if (!Object.keys(after).length) {
      this.state = next;
      return next;
    }
    const undoable = opts.undoable !== false;
    const entry: UndoEntry = { label, at: Date.now(), before, after };
    if (opts.tag) entry.tag = opts.tag;
    const undo = undoable ? this.trimUndo({ past: [...this.undoState.past, entry], future: [] }) : this.undoState;
    this.state = next;
    try {
      await this.write(after, undoable ? { [UNDO_KEY]: undo } : {});
    } catch (error) {
      this.state = prev;
      this.emit({ type: 'error', label, error });
      throw error;
    }
    this.undoState = undo;
    this.counter++;
    this.emit({ type: 'change', label });
    return next;
  }

  /** Replaces the whole library (import-replace, snapshot restore). Undoable. */
  replaceAll(label: string, state: LibraryState): Promise<LibraryState> {
    return this.apply(label, () => repairState(state));
  }

  undo(): Promise<string | undefined> {
    return this.enqueue(() => this.doUndo());
  }

  private async doUndo(): Promise<string | undefined> {
    const entry = this.undoState.past.at(-1);
    if (!entry) return undefined;
    const prev = this.state;
    const undo = { past: this.undoState.past.slice(0, -1), future: [...this.undoState.future, entry] };
    this.state = withKeys(this.state, entry.before);
    try {
      await this.write(entry.before, { [UNDO_KEY]: undo });
    } catch (error) {
      this.state = prev;
      this.emit({ type: 'error', label: entry.label, error });
      throw error;
    }
    this.undoState = undo;
    this.counter++;
    this.emit({ type: 'undo', label: entry.label });
    return entry.label;
  }

  redo(): Promise<string | undefined> {
    return this.enqueue(async () => {
      const entry = this.undoState.future.at(-1);
      if (!entry) return undefined;
      const prev = this.state;
      const undo = { past: [...this.undoState.past, entry], future: this.undoState.future.slice(0, -1) };
      this.state = withKeys(this.state, entry.after);
      try {
        await this.write(entry.after, { [UNDO_KEY]: undo });
      } catch (error) {
        this.state = prev;
        this.emit({ type: 'error', label: entry.label, error });
        throw error;
      }
      this.undoState = undo;
      this.counter++;
      this.emit({ type: 'redo', label: entry.label });
      return entry.label;
    });
  }

  /** Waits for queued writes to finish. */
  flush(): Promise<void> {
    return this.queue.then(() => undefined);
  }
}

/** Keeps only the valid parts of a state that failed validation. */
function salvage(s: LibraryState): LibraryState {
  const base = emptyState();
  const pick = <T,>(rec: unknown, ok: (v: unknown) => boolean): Record<string, T> => {
    const out: Record<string, T> = {};
    if (rec && typeof rec === 'object') for (const [k, v] of Object.entries(rec)) if (ok(v)) out[k] = v as T;
    return out;
  };
  return repairState({
    ...base,
    version: typeof s.version === 'number' ? s.version : base.version,
    folders: pick(s.folders, (v) => validateState({ version: 1, folders: { x: v }, tags: {}, groups: {} }).ok),
    tags: pick(s.tags, (v) => validateState({ version: 1, folders: {}, tags: { x: v }, groups: {} }).ok),
    groups: pick(s.groups, (v) => validateState({ version: 1, folders: {}, tags: {}, groups: { x: v } }).ok),
  });
}

let shared: Store | null = null;
/** One store per JS context. */
export function getStore(): Store {
  shared ??= new Store();
  return shared;
}
export function setStoreForTests(s: Store | null) {
  shared = s;
}
