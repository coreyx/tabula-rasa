/**
 * The service worker's side of agent access: every agent change goes through {@link AgentService.change}, which
 * checks access, works from fresh data, snapshots, writes, checks what was written and rolls back on any failure
 * (design decision 1, REQ-6, REQ-7, REQ-10). {@link AgentService.handle} answers every tool call from the connector.
 */
import { applyBatch } from '../../agent/batch';
import { agentError, TOOL_LEVELS, type ClientInfo, type ErrorBody, type ToolName } from '../../agent/protocol';
import { getGroups, listGroups, overview, search } from '../../agent/read';
import { checkToolRequest, type AgentLogEntry, type ChangeCounts, type CheckedRequest, type Skipped, type ToolInput, type ToolResult } from '../../agent/schemas';
import { appendAgentLog, listAgentLog, type LogStorage } from '../../core/agentlog';
import { newId, validateState, type Group, type Id, type LibraryState } from '../../core/model';
import { loadSettings, type Settings } from '../../core/settings';
import { getSnapshot, pruneSnapshots, snapshotToState, takeSnapshot } from '../../core/snapshots';
import { diffStates, getStore, stateToKeys, withKeys, type KeyValues, type Store, type StoreTx } from '../../core/store';
import { listOpenTabs, saveOpenTabs } from './tabs';

/** Session-storage key set when an automatic rollback failed; agent changes are refused until it is cleared. */
export const AGENT_LOCKED_KEY = 'agentLocked';

/** What {@link AGENT_LOCKED_KEY} holds: when the lock was set and which snapshot holds the library from before. */
export interface AgentLock {
  at: number;
  snapshotTs: number;
}

/** The parts of chrome.storage the service uses, so tests can inject failures. */
export type ServiceStorage = chrome.storage.StorageArea;

export interface AgentServiceDeps {
  store?: Store;
  /** Where the library, snapshots, settings and log live. Defaults to chrome.storage.local. */
  storage?: ServiceStorage;
  /** Where the lock lives. Defaults to chrome.storage.session, which Chrome clears when the browser closes. */
  session?: ServiceStorage;
  now?: () => number;
  newId?: () => string;
}

/** What a change's plan works out from the current library: the next state and what changed, for the log. */
export interface Plan {
  next: LibraryState;
  counts: ChangeCounts;
}

/** One agent change, as the tool layer hands it to the pipeline. */
export interface ChangeRequest<P extends Plan> {
  tool: ToolName;
  client: ClientInfo;
  summary: string;
  /** Refuse with `conflict` unless the library is still at this revision (REQ-10.0.3). */
  expectRevision?: string;
  /** Work out and return the effect without snapshotting or writing anything (REQ-6.0.5). */
  dryRun?: boolean;
  /** Works out the change from the refreshed library, or says why it can't be made. Must not write anything. */
  plan: (state: LibraryState, tx: StoreTx) => P | ErrorBody | Promise<P | ErrorBody>;
  /**
   * Makes this request an undo of the agent change with this id: refused with `conflict` unless that change is still
   * the newest undo entry, and committed by popping it off the undo stack instead of adding a new entry (REQ-7.0.5).
   */
  undoOf?: string;
}

/** The result of a change: the plan as applied (or as it would apply, for a dry run) and the new revision. */
export type ChangeOutcome<P extends Plan> =
  | { ok: true; changeId: string | null; dryRun: boolean; plan: P; revision: string; snapshotTs?: number }
  | { ok: false; error: ErrorBody };

/** What a tool call comes back with: the tool's result, or an error the agent can branch on. */
export type ToolResponse = { ok: true; result: unknown } | { ok: false; error: ErrorBody };

/** Default number of log entries `list_changes` returns. */
export const DEFAULT_CHANGES = 50;

/** True when `v` is an error body rather than a plan. */
function isError(v: unknown): v is ErrorBody {
  return !!v && typeof v === 'object' && 'code' in v && 'message' in v;
}

const ROLLED_BACK = 'The change could not be saved, so the library was put back exactly as it was before. Nothing was changed.';
const LOCKED =
  'An earlier agent change could not be rolled back automatically, so agent changes are paused. Open Tabula Rasa settings, Agent access, to restore the library from the snapshot taken before it.';

export class AgentService {
  readonly store: Store;
  private readonly storage: ServiceStorage;
  private readonly session: ServiceStorage;
  private readonly now: () => number;
  private readonly makeId: () => string;

  constructor(deps: AgentServiceDeps = {}) {
    this.store = deps.store ?? getStore();
    this.storage = deps.storage ?? chrome.storage.local;
    this.session = deps.session ?? chrome.storage.session;
    this.now = deps.now ?? Date.now;
    this.makeId = deps.newId ?? newId;
  }

  /** The current settings, read fresh for every request so a level change in Settings applies at once (REQ-1). */
  settings(): Promise<Settings> {
    return loadSettings(this.storage);
  }

  /** The lock set by a failed rollback, if any. */
  async lock(): Promise<AgentLock | null> {
    const v = (await this.session.get(AGENT_LOCKED_KEY))[AGENT_LOCKED_KEY] as AgentLock | undefined;
    return v && typeof v === 'object' && typeof v.snapshotTs === 'number' ? v : null;
  }

  /** Clears the lock once the user has restored or dismissed the recovery notice. */
  clearLock(): Promise<void> {
    return this.session.remove(AGENT_LOCKED_KEY);
  }

  /**
   * Runs one agent change through the pipeline, inside the store's queue so it never interleaves with another
   * agent request or a service-worker save (REQ-10.0.1). Every outcome except "access off" is logged (REQ-8).
   */
  change<P extends Plan>(req: ChangeRequest<P>): Promise<ChangeOutcome<P>> {
    return this.store.exclusive((tx) => this.run(tx, req));
  }

  private async run<P extends Plan>(tx: StoreTx, req: ChangeRequest<P>): Promise<ChangeOutcome<P>> {
    const changeId = this.makeId();
    const settings = await this.settings();
    // 1. Access. With access off nothing from an agent is stored, not even a log entry (AC 1.1).
    if (settings.agentAccess === 'off') return { ok: false, error: accessOff() };
    if (settings.agentAccess !== 'write') {
      return this.refuse(req, changeId, agentError('read-only', 'Tabula Rasa agent access is set to Read only, so changes are not allowed. Nothing was changed.'));
    }
    if (await this.lock()) return this.refuse(req, changeId, agentError('recovery-needed', LOCKED), 'failed');

    // 2. Work from what is stored now, even if a page's change event hasn't reached this store yet (REQ-10.0.2).
    await tx.refresh();
    const prev = tx.getState();

    // 3. Stale revision, or an undo of a change that something else has followed.
    if (req.undoOf !== undefined && tx.lastUndoTag() !== req.undoOf) {
      return this.refuse(
        req,
        changeId,
        agentError(
          'conflict',
          'That change is no longer the newest change, so it cannot be undone on its own. Use restore_before_change to go back to before it. Nothing was changed.',
          { revision: tx.revision() },
        ),
      );
    }
    if (req.expectRevision !== undefined && req.expectRevision !== tx.revision()) {
      return this.refuse(
        req,
        changeId,
        agentError('conflict', 'The library changed since you read it. Read it again and send the change with the new revision. Nothing was changed.', {
          revision: tx.revision(),
        }),
      );
    }

    // 4. Work out the change. A batch that fails part way changes nothing because the plan is pure.
    const plan = await req.plan(prev, tx);
    if (isError(plan)) return this.refuse(req, changeId, plan);
    if (req.dryRun) {
      await this.log({ ...this.entry(req, changeId, 'dry-run'), counts: plan.counts });
      return { ok: true, changeId: null, dryRun: true, plan, revision: tx.revision() };
    }

    // 5. Snapshot first; if it can't be written, nothing else happens (REQ-6.0.2).
    const before = stateToKeys(prev);
    let snapshotTs: number;
    try {
      const meta = await takeSnapshot('agent', { data: before, label: req.summary, client: req.client.name, storage: this.storage, now: this.now() });
      if (!meta) throw new Error('no snapshot');
      snapshotTs = meta.ts;
    } catch {
      return this.refuse(req, changeId, agentError('snapshot-failed', 'A safety snapshot could not be saved, so the change was not made. Nothing was changed.'), 'failed');
    }

    // 6.–8. Write, check what was written, and roll back if either fails.
    const { after } = diffStates(prev, plan.next);
    let written = false;
    try {
      if (req.undoOf !== undefined) await tx.undo();
      else await tx.apply(req.summary, () => plan.next, { tag: changeId });
      written = true;
      if (!(await this.readBackMatches(after)) || !validateState(tx.getState()).ok) throw new Error('read-back');
    } catch {
      // Keys this change created have no value in the snapshot, so they are removed.
      const removeKeys = Object.keys(after).filter((k) => !(k in before));
      const restored = await this.rollback(tx, before, removeKeys, written && req.undoOf === undefined ? changeId : undefined);
      if (!restored) {
        await this.session.set({ [AGENT_LOCKED_KEY]: { at: this.now(), snapshotTs } satisfies AgentLock });
        await this.log({ ...this.entry(req, changeId, 'failed'), code: 'recovery-needed', snapshotTs });
        return {
          ok: false,
          error: agentError(
            'recovery-needed',
            'The change could not be saved and the library could not be put back automatically. Agent changes are paused until the user restores the library from the snapshot in Tabula Rasa settings.',
            { snapshotTs },
          ),
        };
      }
      await this.log({ ...this.entry(req, changeId, 'rolled-back'), code: 'rolled-back', snapshotTs });
      return { ok: false, error: agentError('rolled-back', ROLLED_BACK, { revision: tx.revision() }) };
    }

    // 9. Keep agent snapshots to their limit and record the change.
    await pruneSnapshots(settings.snapshotLimit, this.storage, { agentLimit: settings.agentSnapshotLimit }).catch(() => undefined);
    await this.log({ ...this.entry(req, changeId, 'applied'), counts: plan.counts, snapshotTs });
    return { ok: true, changeId, dryRun: false, plan, revision: tx.revision(), snapshotTs };
  }

  /**
   * Answers one tool call from the connector: checks the tool and its parameters, checks the access level, and runs
   * it. Reads run inside the store's queue after a refresh, so the revision they report matches what they read.
   */
  async handle(tool: unknown, params: unknown, client: ClientInfo): Promise<ToolResponse> {
    const checked = checkToolRequest(tool, params);
    if (!checked.ok) return checked;
    const req = checked.request;
    if (TOOL_LEVELS[req.tool] === 'read') {
      const settings = await this.settings();
      if (settings.agentAccess === 'off') return { ok: false, error: accessOff() };
      return this.read(req);
    }
    switch (req.tool) {
      case 'apply_changes':
        return this.applyChanges(req.params, client);
      case 'undo_last_change':
        return this.undoLast(req.params, client);
      case 'restore_before_change':
        return this.restoreBefore(req.params, client);
      case 'save_open_tabs':
        return saveOpenTabs(this, req.params, client);
      default:
        return { ok: false, error: agentError('invalid', 'This tool is not available in this version of the Tabula Rasa extension.', { path: ['tool'] }) };
    }
  }

  /** The read tools (REQ-3, REQ-5.0.1). */
  private async read(req: CheckedRequest): Promise<ToolResponse> {
    if (req.tool === 'list_open_tabs') return { ok: true, result: await listOpenTabs() };
    if (req.tool === 'list_changes') {
      return listAgentLog(this.storage as unknown as LogStorage).then((all) => ({ ok: true, result: { changes: all.slice(0, req.params.limit ?? DEFAULT_CHANGES) } }));
    }
    return this.store.exclusive(async (tx): Promise<ToolResponse> => {
      await tx.refresh();
      const state = tx.getState();
      const rev = tx.revision();
      switch (req.tool) {
        case 'library_overview':
          return { ok: true, result: overview(state, rev) };
        case 'list_groups':
          return wrap(listGroups(state, rev, req.params));
        case 'get_groups':
          return { ok: true, result: getGroups(state, rev, req.params.groupIds) };
        case 'search_library':
          return wrap(search(state, rev, req.params));
        default:
          return { ok: false, error: agentError('invalid', 'This tool is not available in this version of the Tabula Rasa extension.', { path: ['tool'] }) };
      }
    });
  }

  /** `apply_changes`: a batch of operations through the pipeline (REQ-4). */
  private async applyChanges(params: ToolInput<'apply_changes'>, client: ClientInfo): Promise<ToolResponse> {
    type BatchPlan = Plan & { created: Record<string, Id>; skipped: Skipped[] };
    const out = await this.change<BatchPlan>({
      tool: 'apply_changes',
      client,
      summary: params.summary,
      expectRevision: params.expectRevision,
      dryRun: params.dryRun,
      plan: (state) => {
        const r = applyBatch(state, params.ops, { newId: this.makeId, now: this.now() });
        return r.ok ? { next: r.state, counts: r.counts, created: r.created, skipped: r.skipped } : r.error;
      },
    });
    if (!out.ok) return out;
    const result: ToolResult<'apply_changes'> = {
      changeId: out.changeId,
      dryRun: out.dryRun,
      counts: out.plan.counts,
      created: out.plan.created,
      skipped: out.plan.skipped,
      revision: out.revision,
    };
    return { ok: true, result };
  }

  /** `undo_last_change`: undoes an agent's change while it is still the newest undo entry (REQ-7.0.5). */
  private async undoLast(params: ToolInput<'undo_last_change'>, client: ClientInfo): Promise<ToolResponse> {
    const out = await this.change({
      tool: 'undo_last_change',
      client,
      summary: 'Undo the last agent change',
      undoOf: params.changeId,
      plan: (state, tx) => ({ next: withKeys(state, tx.peekUndo()!.before), counts: {} }),
    });
    if (!out.ok) return out;
    return { ok: true, result: { changeId: params.changeId, revision: out.revision } satisfies ToolResult<'undo_last_change'> };
  }

  /**
   * `restore_before_change`: puts the library back to the snapshot taken before an agent change. The restore is a
   * change of its own, with its own snapshot and undo entry, so it can be undone too (REQ-7.0.4).
   */
  private async restoreBefore(params: ToolInput<'restore_before_change'>, client: ClientInfo): Promise<ToolResponse> {
    const entry = (await listAgentLog(this.storage as unknown as LogStorage)).find((e) => e.id === params.changeId && e.result === 'applied' && e.snapshotTs !== undefined);
    if (!entry) {
      return { ok: false, error: agentError('not-found', 'There is no agent change with that id and a snapshot. Use list_changes to see recent changes.', { id: params.changeId }) };
    }
    const snap = await getSnapshot(entry.snapshotTs!, this.storage);
    const target = snap ? snapshotToState(snap) : null;
    if (!target) {
      return {
        ok: false,
        error: agentError('not-found', 'The snapshot taken before that change is no longer kept, so the library cannot be restored to it.', { id: params.changeId }),
      };
    }
    const out = await this.change({
      tool: 'restore_before_change',
      client,
      summary: `Restore to before: ${entry.summary}`,
      plan: (state) => ({ next: reuseUnchanged(state, target), counts: {} }),
    });
    if (!out.ok) return out;
    return { ok: true, result: { changeId: out.changeId!, restoredFrom: params.changeId, revision: out.revision } satisfies ToolResult<'restore_before_change'> };
  }

  /** True when every written key reads back exactly as written (removed keys read back absent). */
  private async readBackMatches(after: KeyValues): Promise<boolean> {
    const keys = Object.keys(after);
    if (!keys.length) return true;
    const stored = await this.storage.get(keys);
    return keys.every((k) => canonicalJson(stored[k] ?? null) === canonicalJson(after[k] ?? null));
  }

  /** Writes the snapshot back and checks it landed. Resolves false if either step fails (REQ-7.0.1, 7.0.3). */
  private async rollback(tx: StoreTx, before: KeyValues, removeKeys: string[], tag: string | undefined): Promise<boolean> {
    try {
      await tx.rollback(before, removeKeys, tag);
      const expected: KeyValues = { ...before };
      for (const k of removeKeys) expected[k] = null;
      return await this.readBackMatches(expected);
    } catch {
      return false;
    }
  }

  /** Logs and returns a refusal. Nothing in the library was touched. */
  private async refuse<P extends Plan>(req: ChangeRequest<P>, changeId: string, error: ErrorBody, result: AgentLogEntry['result'] = 'refused'): Promise<ChangeOutcome<P>> {
    await this.log({ ...this.entry(req, changeId, result), code: error.code });
    return { ok: false, error };
  }

  /** The common fields of a log entry for this request. */
  private entry(req: { tool: ToolName; client: ClientInfo; summary: string }, id: string, result: AgentLogEntry['result']): AgentLogEntry {
    const client: AgentLogEntry['client'] = { name: req.client.name };
    if (req.client.version !== undefined) client.version = req.client.version;
    return { id, at: this.now(), client, tool: req.tool, summary: req.summary, result };
  }

  /** Appends to the activity log. A log that can't be written never fails the request it describes. */
  private async log(entry: AgentLogEntry): Promise<void> {
    await appendAgentLog(entry, this.storage as unknown as LogStorage).catch(() => undefined);
  }
}

/** Turns a read helper's result into a tool response. */
function wrap(r: { ok: true; value: unknown } | { ok: false; error: ErrorBody }): ToolResponse {
  return r.ok ? { ok: true, result: r.value } : r;
}

/**
 * `next` with every part that equals `prev`'s replaced by `prev`'s own object. The store writes only what differs by
 * reference, so a restore from a snapshot then writes only the groups and core data that actually change.
 */
export function reuseUnchanged(prev: LibraryState, next: LibraryState): LibraryState {
  const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
  const groups: Record<Id, Group> = {};
  let groupsSame = Object.keys(prev.groups).length === Object.keys(next.groups).length;
  for (const [id, g] of Object.entries(next.groups)) {
    if (prev.groups[id] && same(prev.groups[id], g)) groups[id] = prev.groups[id];
    else {
      groups[id] = g;
      groupsSame = false;
    }
  }
  return {
    version: next.version,
    folders: same(prev.folders, next.folders) ? prev.folders : next.folders,
    tags: same(prev.tags, next.tags) ? prev.tags : next.tags,
    deletedDefaultTags: same(prev.deletedDefaultTags, next.deletedDefaultTags) ? prev.deletedDefaultTags : next.deletedDefaultTags,
    groups: groupsSame ? prev.groups : groups,
  };
}

/**
 * JSON for a value with every object's keys in sorted order. Chrome's storage keeps objects as its own dictionaries,
 * which hand their keys back sorted rather than in the order they were written, so comparing what was written with
 * what reads back has to ignore key order or every change would look like a failed write.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** The error every tool returns while agent access is off (AC 1.1). */
export function accessOff(): ErrorBody {
  return agentError('access-off', 'Tabula Rasa agent access is turned off. The user can turn it on in Tabula Rasa settings, under Agent access.');
}
