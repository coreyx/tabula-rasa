/**
 * The pure batch engine behind `apply_changes`. It folds a list of checked operations over an immutable library
 * state with the existing ops in src/core/ops.ts, so either every operation applies or, on the first failure, the
 * input state is returned untouched and nothing is written (REQ-4.0.3). It never touches storage; the extension's
 * change pipeline decides whether to write the result, which also makes dry runs free (REQ-4.0.5).
 */
import { normalizeEditedUrl, newId, type Id, type LibraryState, type SavedTab } from '../core/model';
import * as ops from '../core/ops';
import { agentError, type ErrorBody } from './protocol';
import type { ChangeCounts, CountKey, IdOrRef, Operation, Skipped } from './schemas';

/** Hooks that make the engine deterministic in tests. */
export interface BatchContext {
  /** Makes ids for new folders, groups, tabs and tags. Defaults to `newId`. */
  newId?: () => Id;
  /** Creation time for new folders and groups. Defaults to now. */
  now?: number;
}

/** A batch that applied. `changed` is false when every operation turned out to be a no-op. */
export interface BatchSuccess {
  ok: true;
  state: LibraryState;
  changed: boolean;
  counts: ChangeCounts;
  /** The real id each temporary reference got (REQ-4.0.4). */
  created: Record<string, Id>;
  skipped: Skipped[];
}

export type BatchResult = BatchSuccess | { ok: false; error: ErrorBody };

/** A failure inside one operation; caught by `applyBatch` and turned into an error body. */
class BatchFailure extends Error {
  constructor(
    readonly code: 'invalid' | 'not-found' | 'locked',
    message: string,
    readonly id?: string,
  ) {
    super(message);
  }
}

/**
 * Applies `operations` in order to `state`. Temporary references get their ids up front; a reference used before
 * the operation that creates it, or never created, is `invalid`. An id that doesn't exist is `not-found`, naming
 * the 1-based operation and the id (AC 4.2). Locked groups are never deleted: operations that would delete one
 * leave it in place and list it under `skipped` (REQ-4.0.7, AC 4.5).
 */
export function applyBatch(state: LibraryState, operations: readonly Operation[], ctx: BatchContext = {}): BatchResult {
  const makeId = ctx.newId ?? newId;
  const createdAt = ctx.now ?? Date.now();
  let refs: Map<string, { id: Id; at: number }>;
  try {
    refs = assignRefs(operations, makeId);
  } catch (e) {
    return { ok: false, error: toError(e, e instanceof RefFailure ? e.index : 0) };
  }
  const counts: ChangeCounts = {};
  const skipped: Skipped[] = [];
  let current = state;
  for (let i = 0; i < operations.length; i++) {
    const step = new Step(current, i, refs, makeId, createdAt, counts, skipped);
    try {
      const next = step.run(operations[i]);
      if (next === current) skipped.push({ op: i + 1, id: primaryId(operations[i], step), reason: 'unchanged' });
      current = next;
    } catch (e) {
      return { ok: false, error: toError(e, i) };
    }
  }
  const created: Record<string, Id> = {};
  for (const [name, { id }] of refs) created[name] = id;
  return { ok: true, state: current, changed: current !== state, counts, created, skipped: dedupeSkipped(skipped) };
}

/** A problem with a temporary reference, found before any operation runs. */
class RefFailure extends BatchFailure {
  constructor(
    readonly index: number,
    message: string,
  ) {
    super('invalid', message);
  }
}

/** Gives every `ref` a fresh id and remembers which operation creates it, so uses can be checked against it. */
function assignRefs(operations: readonly Operation[], makeId: () => Id): Map<string, { id: Id; at: number }> {
  const refs = new Map<string, { id: Id; at: number }>();
  operations.forEach((op, i) => {
    if (!('ref' in op) || op.ref === undefined) return;
    if (refs.has(op.ref)) throw new RefFailure(i, `The reference "${op.ref}" is created by more than one operation.`);
    refs.set(op.ref, { id: makeId(), at: i });
  });
  return refs;
}

/** Runs one operation against the state it receives, checking every id it names first. */
class Step {
  constructor(
    private readonly state: LibraryState,
    private readonly index: number,
    private readonly refs: Map<string, { id: Id; at: number }>,
    private readonly makeId: () => Id,
    private readonly createdAt: number,
    private readonly counts: ChangeCounts,
    private readonly skipped: Skipped[],
  ) {}

  /** The new id this operation creates, if it has a reference; otherwise a fresh id. */
  newIdFor(ref: string | undefined): Id {
    return ref === undefined ? this.makeId() : this.refs.get(ref)!.id;
  }

  /** Applies `op` to this step's state and returns the new state, or the same object when nothing changed. */
  run(op: Operation): LibraryState {
    const s = this.state;
    switch (op.op) {
      case 'createFolder': {
        const parentId = op.parentId == null ? null : this.folder(op.parentId);
        const next = ops.createFolder(s, { id: this.newIdFor(op.ref), name: op.name, parentId, index: op.index, color: op.color, createdAt: this.createdAt });
        this.count('foldersCreated');
        return next;
      }
      case 'renameFolder':
        return this.counted('foldersRenamed', ops.renameFolder(s, this.folder(op.folderId), op.name));
      case 'setFolderColor':
        return ops.setFolderColor(s, this.folder(op.folderId), op.color ?? undefined);
      case 'moveFolder': {
        const id = this.folder(op.folderId);
        const parentId = op.parentId === null ? null : this.folder(op.parentId);
        return this.counted('foldersMoved', ops.moveFolder(s, id, parentId, op.index));
      }
      case 'deleteFolder': {
        const id = this.folder(op.folderId);
        const next = ops.deleteFolder(s, id, op.mode);
        this.count('foldersDeleted', Object.keys(s.folders).length - Object.keys(next.folders).length);
        this.countDeletedGroups(next);
        if (op.mode === 'delete') {
          // Locked groups in the deleted subtree survive and move up; report them so the agent knows.
          for (const g of Object.values(s.groups)) if (g.locked && g.folderId && !next.folders[g.folderId] && s.folders[g.folderId]) this.skip(g.id, 'locked');
        }
        return next;
      }
      case 'createGroup': {
        const folderId = op.folderId == null ? null : this.folder(op.folderId);
        const tabs = op.tabs.map((t, k) => this.newTab(t.url, t.title, k));
        const next = ops.createGroup(s, { id: this.newIdFor(op.ref), title: op.title.trim(), folderId, index: op.index, tabs, createdAt: this.createdAt });
        this.count('groupsCreated');
        return next;
      }
      case 'renameGroup':
        return this.counted('groupsRenamed', ops.renameGroup(s, this.group(op.groupId), op.title));
      case 'setGroupNote':
        return ops.setGroupNote(s, this.group(op.groupId), op.note);
      case 'setGroupFlags': {
        // The schema already refuses this; checked again because unlocking must never reach the ops.
        if ((op as { locked?: unknown }).locked === false) throw new BatchFailure('invalid', 'Agents can lock groups but not unlock them.');
        const ids = op.groupIds.map((g) => this.group(g));
        let next = s;
        if (op.starred !== undefined) next = ops.setGroupFlag(next, ids, 'starred', op.starred);
        if (op.collapsed !== undefined) next = ops.setGroupFlag(next, ids, 'collapsed', op.collapsed);
        // The schema only lets `locked` be true: agents can lock but never unlock.
        if (op.locked) next = ops.setGroupFlag(next, ids, 'locked', true);
        return next;
      }
      case 'setGroupTags':
        return ops.setGroupTags(s, this.group(op.groupId), op.tagIds.map((t) => this.tag(t)));
      case 'moveGroups': {
        const ids = op.groupIds.map((g) => this.group(g));
        const folderId = op.folderId === null ? null : this.folder(op.folderId);
        return this.counted('groupsMoved', ops.moveGroups(s, ids, folderId, op.index), ids.length);
      }
      case 'mergeGroups': {
        const target = this.group(op.targetId);
        const sources = op.sourceIds.map((g) => this.group(g)).filter((id) => id !== target);
        // Merging deletes the source groups, so a locked source stays as it is.
        const unlocked = sources.filter((id) => {
          if (!s.groups[id].locked) return true;
          this.skip(id, 'locked');
          return false;
        });
        return this.counted('groupsMerged', ops.mergeGroups(s, target, unlocked), unlocked.length);
      }
      case 'deleteGroups': {
        const ids = op.groupIds.map((g) => this.group(g));
        for (const id of ids) if (s.groups[id].locked) this.skip(id, 'locked');
        const next = ops.deleteGroups(s, ids);
        this.countDeletedGroups(next);
        return next;
      }
      case 'moveTabs': {
        const groupId = this.group(op.groupId);
        this.tabs(op.tabIds);
        return this.counted('tabsMoved', ops.moveTabs(s, op.tabIds, groupId, op.index), op.tabIds.length);
      }
      case 'newGroupFromTabs': {
        this.tabs(op.tabIds);
        const folderId = op.folderId == null ? null : this.folder(op.folderId);
        const next = ops.createGroupFromTabs(s, op.tabIds, { id: this.newIdFor(op.ref), title: op.title?.trim(), folderId, index: op.index, createdAt: this.createdAt });
        this.count('groupsCreated');
        this.count('tabsMoved', op.tabIds.length);
        return next;
      }
      case 'updateTab': {
        this.tabs([op.tabId]);
        const patch: { title?: string; starred?: boolean } = {};
        if (op.title !== undefined) patch.title = op.title;
        if (op.starred !== undefined) patch.starred = op.starred;
        return ops.updateTab(s, op.tabId, patch);
      }
      case 'deleteTabs': {
        const where = this.tabs(op.tabIds);
        const deletable = op.tabIds.filter((t) => {
          if (!s.groups[where.get(t)!].locked) return true;
          this.skip(t, 'locked');
          return false;
        });
        const next = ops.deleteTabs(s, deletable);
        if (next !== s) {
          this.count('tabsDeleted', deletable.length);
          // Deleting a group's last tab deletes the group too.
          this.countDeletedGroups(next);
        }
        return next;
      }
      case 'createTag':
        return this.counted('tagsChanged', ops.createTag(s, { id: this.newIdFor(op.ref), name: op.name, color: op.color }));
      case 'updateTag': {
        const patch: { name?: string; color?: string } = {};
        if (op.name !== undefined) patch.name = op.name;
        if (op.color !== undefined) patch.color = op.color;
        return this.counted('tagsChanged', ops.updateTag(s, this.tag(op.tagId), patch));
      }
      case 'deleteTag':
        return this.counted('tagsChanged', ops.deleteTag(s, this.tag(op.tagId)));
    }
  }

  // ---------- Id checks ----------

  /** Turns an id or reference into a real id, refusing a reference that isn't created before this operation. */
  resolve(x: IdOrRef): Id {
    if (typeof x === 'string') return x;
    const r = this.refs.get(x.ref);
    if (!r) throw new BatchFailure('invalid', `The reference "${x.ref}" is not created by any operation in this batch.`, x.ref);
    if (r.at >= this.index) throw new BatchFailure('invalid', `The reference "${x.ref}" is used before the operation that creates it.`, x.ref);
    return r.id;
  }

  /** The id of an existing folder, or `not-found`. */
  folder(x: IdOrRef): Id {
    const id = this.resolve(x);
    if (!this.state.folders[id]) throw new BatchFailure('not-found', `There is no folder with id ${id}.`, id);
    return id;
  }

  /** The id of an existing group, or `not-found`. */
  group(x: IdOrRef): Id {
    const id = this.resolve(x);
    if (!this.state.groups[id]) throw new BatchFailure('not-found', `There is no group with id ${id}.`, id);
    return id;
  }

  /** The id of an existing tag, or `not-found`. */
  tag(x: IdOrRef): Id {
    const id = this.resolve(x);
    if (!this.state.tags[id]) throw new BatchFailure('not-found', `There is no tag with id ${id}.`, id);
    return id;
  }

  /** Checks every tab id exists and returns the group each one is in. */
  tabs(ids: readonly Id[]): Map<Id, Id> {
    const want = new Set(ids);
    const where = new Map<Id, Id>();
    for (const g of Object.values(this.state.groups)) for (const t of g.tabs) if (want.has(t.id)) where.set(t.id, g.id);
    const missing = ids.find((t) => !where.has(t));
    if (missing !== undefined) throw new BatchFailure('not-found', `There is no saved tab with id ${missing}.`, missing);
    return where;
  }

  /** A saved tab for `createGroup`. Links that can't be opened safely, such as `javascript:`, are refused. */
  newTab(url: string, title: string, k: number): SavedTab {
    const href = normalizeEditedUrl(url);
    if (!href) throw new BatchFailure('invalid', `Tab ${k + 1} has a link that can't be saved. Use an http, https or other openable link.`);
    return { id: this.makeId(), url: href, title: title.trim() || href };
  }

  // ---------- Bookkeeping ----------

  /** Adds `n` to one effect count. */
  count(key: CountKey, n = 1): void {
    if (n > 0) this.counts[key] = (this.counts[key] ?? 0) + n;
  }

  /** Counts `key` only when the op changed something, and returns its state. */
  counted(key: CountKey, next: LibraryState, n = 1): LibraryState {
    if (next !== this.state) this.count(key, n);
    return next;
  }

  /** Adds the groups that disappeared between this step's input and `next` to `groupsDeleted`. */
  countDeletedGroups(next: LibraryState): void {
    let n = 0;
    for (const id of Object.keys(this.state.groups)) if (!next.groups[id]) n++;
    this.count('groupsDeleted', n);
  }

  /** Records an item this operation left alone. */
  skip(id: Id, reason: Skipped['reason']): void {
    this.skipped.push({ op: this.index + 1, id, reason });
  }
}

/** The id an operation is mainly about, for an `unchanged` entry. */
function primaryId(op: Operation, step: Step): string {
  // The operation has already run, so its ids resolve.
  const pick = (x: IdOrRef) => step.resolve(x);
  switch (op.op) {
    case 'renameFolder':
    case 'setFolderColor':
    case 'moveFolder':
    case 'deleteFolder':
      return pick(op.folderId);
    case 'renameGroup':
    case 'setGroupNote':
    case 'setGroupTags':
      return pick(op.groupId);
    case 'setGroupFlags':
    case 'moveGroups':
    case 'deleteGroups':
      return pick(op.groupIds[0]);
    case 'mergeGroups':
      return pick(op.targetId);
    case 'moveTabs':
    case 'newGroupFromTabs':
    case 'deleteTabs':
      return op.tabIds[0];
    case 'updateTab':
      return op.tabId;
    case 'updateTag':
    case 'deleteTag':
      return pick(op.tagId);
    default:
      return '';
  }
}

/** An operation that only skipped locked items also reports `unchanged`; the `locked` entry says more, so keep that. */
function dedupeSkipped(list: Skipped[]): Skipped[] {
  const lockedOps = new Set(list.filter((s) => s.reason === 'locked').map((s) => s.op));
  return list.filter((s) => s.reason === 'locked' || !lockedOps.has(s.op));
}

/** Turns a failure in operation `index` into an error body naming the 1-based operation and the id involved. */
function toError(e: unknown, index: number): ErrorBody {
  const operation = index + 1;
  if (e instanceof BatchFailure) {
    return agentError(e.code, `Operation ${operation}: ${e.message} Nothing was changed.`, e.id === undefined ? { operation } : { operation, id: e.id });
  }
  if (e instanceof ops.OpError) {
    const code = e.code === 'not-found' ? 'not-found' : e.code === 'locked' ? 'locked' : 'invalid';
    return agentError(code, `Operation ${operation}: ${e.message} Nothing was changed.`, { operation });
  }
  throw e;
}
