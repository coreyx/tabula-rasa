/** The agent activity log keeps the newest 200 entries and survives bad stored data (REQ-8). */
import { describe, expect, it } from 'vitest';
import type { AgentLogEntry } from '../../agent/schemas';
import { AGENT_LOG_KEY, AGENT_LOG_LIMIT, appendAgentLog, clearAgentLog, listAgentLog } from '../agentlog';

const entry = (n: number): AgentLogEntry => ({
  id: 'c' + n,
  at: n,
  client: { name: 'Test agent', version: '1.0' },
  tool: 'apply_changes',
  summary: 'Change ' + n,
  result: 'applied',
  counts: { groupsMoved: n },
  snapshotTs: n,
});
const data = () => (chrome.storage.local as unknown as { data: Record<string, unknown> }).data;

describe('agent log', () => {
  it('is empty at first', async () => {
    expect(await listAgentLog()).toEqual([]);
  });

  it('lists entries newest first', async () => {
    await appendAgentLog(entry(1));
    await appendAgentLog(entry(2));
    expect((await listAgentLog()).map((e) => e.id)).toEqual(['c2', 'c1']);
  });

  it('keeps only the newest 200', async () => {
    for (let i = 0; i < AGENT_LOG_LIMIT + 5; i++) await appendAgentLog(entry(i));
    const list = await listAgentLog();
    expect(list).toHaveLength(AGENT_LOG_LIMIT);
    expect(list[0].id).toBe('c' + (AGENT_LOG_LIMIT + 4));
    expect(list.at(-1)!.id).toBe('c5');
  });

  it('drops stored entries that do not match the schema', async () => {
    data()[AGENT_LOG_KEY] = [entry(1), { id: 'x', evil: true }, 'junk', entry(2)];
    expect((await listAgentLog()).map((e) => e.id)).toEqual(['c1', 'c2']);
    data()[AGENT_LOG_KEY] = 'not a list';
    expect(await listAgentLog()).toEqual([]);
  });

  it('clears', async () => {
    await appendAgentLog(entry(1));
    await clearAgentLog();
    expect(await listAgentLog()).toEqual([]);
    expect(AGENT_LOG_KEY in data()).toBe(false);
  });
});
