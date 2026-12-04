/**
 * The agent activity log (REQ-8): one entry per agent change or refused change, newest first, kept in
 * chrome.storage.local under "agentLog" so Settings can show it and offer "Restore to before this".
 */
import { agentLogEntrySchema, type AgentLogEntry } from '../agent/schemas';

export const AGENT_LOG_KEY = 'agentLog';
/** Most entries kept; older ones drop off the end. Their snapshots are pruned on their own schedule. */
export const AGENT_LOG_LIMIT = 200;

/** The subset of chrome.storage.StorageArea the log needs, so tests can pass a fake. */
export interface LogStorage {
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string): Promise<void>;
}

const local = (): LogStorage => chrome.storage.local as unknown as LogStorage;

/** Every entry, newest first. Entries that don't match the schema (hand-edited or from a future version) are left out. */
export async function listAgentLog(storage: LogStorage = local()): Promise<AgentLogEntry[]> {
  const raw = (await storage.get(AGENT_LOG_KEY))[AGENT_LOG_KEY];
  if (!Array.isArray(raw)) return [];
  const out: AgentLogEntry[] = [];
  for (const item of raw) {
    const r = agentLogEntrySchema.safeParse(item);
    if (r.success) out.push(r.data);
  }
  return out;
}

/** Adds an entry at the top and drops whatever falls past the cap. Resolves with the new list. */
export async function appendAgentLog(entry: AgentLogEntry, storage: LogStorage = local()): Promise<AgentLogEntry[]> {
  const next = [entry, ...(await listAgentLog(storage))].slice(0, AGENT_LOG_LIMIT);
  await storage.set({ [AGENT_LOG_KEY]: next });
  return next;
}

/** Empties the log ("Clear log" in Settings). The snapshots it pointed at are kept. */
export async function clearAgentLog(storage: LogStorage = local()): Promise<void> {
  await storage.remove(AGENT_LOG_KEY);
}
