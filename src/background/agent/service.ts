/**
 * The service worker's side of agent access: every agent change goes through {@link AgentService.change}, which
 * checks access, works from fresh data, snapshots, writes, checks what was written and rolls back on any failure
 * (design decision 1, REQ-6, REQ-7, REQ-10). Read tools and the remaining tools build on it in later steps.
 */
import { appendAgentLog, type LogStorage } from '../../core/agentlog';
import { newId, validateState, type LibraryState } from '../../core/model';
import { loadSettings, type Settings } from '../../core/settings';
import { pruneSnapshots, takeSnapshot } from '../../core/snapshots';
import { diffStates, getStore, stateToKeys, type KeyValues, type Store, type StoreTx } from '../../core/store';
import { agentError, type ClientInfo, type ErrorBody, type ToolName } from '../../agent/protocol';
import type { AgentLogEntry, ChangeCounts } from '../../agent/schemas';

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
  /** Pure: works out the change from the refreshed library, or says why it can't be made. */
  plan: (state: LibraryState) => P | ErrorBody | Promise<P | ErrorBody>;
}

/** The result of a change: the plan as applied (or as it would apply, for a dry run) and the new revision. */
export type ChangeOutcome<P extends Plan> =
  | { ok: true; changeId: string | null; dryRun: boolean; plan: P; revision: string; snapshotTs?: number }
  | { ok: false; error: ErrorBody };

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

    // 3. Stale revision.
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
    const plan = await req.plan(prev);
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
      await tx.apply(req.summary, () => plan.next, { tag: changeId });
      written = true;
      if (!(await this.readBackMatches(after)) || !validateState(tx.getState()).ok) throw new Error('read-back');
    } catch {
      // Keys this change created have no value in the snapshot, so they are removed.
      const removeKeys = Object.keys(after).filter((k) => !(k in before));
      const restored = await this.rollback(tx, before, removeKeys, written ? changeId : undefined);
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

  /** True when every written key reads back exactly as written (removed keys read back absent). */
  private async readBackMatches(after: KeyValues): Promise<boolean> {
    const keys = Object.keys(after);
    if (!keys.length) return true;
    const stored = await this.storage.get(keys);
    return keys.every((k) => JSON.stringify(stored[k] ?? null) === JSON.stringify(after[k] ?? null));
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

/** The error every tool returns while agent access is off (AC 1.1). */
export function accessOff(): ErrorBody {
  return agentError('access-off', 'Tabula Rasa agent access is turned off. The user can turn it on in Tabula Rasa settings, under Agent access.');
}
