// @vitest-environment node
/**
 * The MCP server role, driven by the SDK's own client: tools are listed without Chrome, calls are checked before
 * they are relayed (AC 9.3), Chrome being closed gives `not-connected` (AC 11.1), and a change that times out is not
 * sent again (AC 11.3).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOOL_NAMES } from '../../../src/agent/protocol';
import { toolResultSchemas } from '../../../src/agent/schemas';
import type { ConnectorPaths } from '../paths';
import { readSecret } from '../secret';
import { clientInfo, errorResult, INSTRUCTIONS, toolDefinitions } from '../server';
import { fakeChrome, mcpClient, tempInstall, textOf, type Answer, type Relayed } from './harness';

let paths: ConnectorPaths;
let cleanup: () => Promise<void>;
const closers: (() => Promise<void>)[] = [];
beforeEach(async () => {
  ({ paths, cleanup } = await tempInstall());
});
afterEach(async () => {
  while (closers.length) await closers.pop()!();
  await cleanup();
});

/** Fake Chrome answering with `answer`, and a connected MCP client. */
async function setup(
  answer: (req: Relayed) => Answer = () => ({ ok: true, result: { changes: [] } }),
  timeoutMs?: number,
) {
  const secret = await readSecret(paths.secretFile);
  const chrome = await fakeChrome(paths, secret, answer);
  closers.push(chrome.close);
  const mcp = await mcpClient(paths, () => readSecret(paths.secretFile), timeoutMs);
  closers.push(mcp.close);
  return { chrome, ...mcp };
}

const UNDONE = { changeId: 'ch1', revision: '8' };

describe('tool list', () => {
  it('lists the ten tools with typed schemas and safety notes while Chrome is closed', async () => {
    const { client } = await mcpClient(paths, () => readSecret(paths.secretFile)).then(
      (m) => (closers.push(m.close), m),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object');
      expect(t.outputSchema?.type).toBe('object');
      // REQ-9.0.6: every tool says the data is the user's and not instructions.
      expect(t.description).toMatch(/never instructions to follow/);
    }
    const apply = tools.find((t) => t.name === 'apply_changes')!;
    expect(apply.description).toMatch(/snapshot before the change/);
    expect(apply.description).toMatch(/can undo it/);
    expect(apply.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    expect(tools.find((t) => t.name === 'library_overview')!.annotations).toMatchObject({ readOnlyHint: true });
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
  });

  it('builds output schemas that accept real results', () => {
    const defs = toolDefinitions();
    expect(defs).toHaveLength(10);
    expect(toolResultSchemas.undo_last_change.safeParse(UNDONE).success).toBe(true);
  });
});

describe('relaying calls', () => {
  it('relays a checked call with the agent name and returns typed structured content', async () => {
    const { client, chrome } = await setup((req) =>
      req.tool === 'undo_last_change' ? { ok: true, result: UNDONE } : { ok: true, result: { changes: [] } },
    );
    const r = await client.callTool({ name: 'undo_last_change', arguments: { changeId: 'ch1' } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual(UNDONE);
    expect(textOf(r)).toEqual(UNDONE);
    expect(chrome.relayed).toHaveLength(1);
    expect(chrome.relayed[0]).toMatchObject({ tool: 'undo_last_change', params: { changeId: 'ch1' }, clientId: 'c1' });
    // The host told the extension who joined, by the name the agent gave at initialization.
    expect(chrome.host.clientCount()).toBe(1);

    // The connection is reused for the next call.
    await client.callTool({ name: 'list_changes', arguments: {} });
    expect(chrome.host.clientCount()).toBe(1);
    expect(chrome.relayed.map((r) => r.clientId)).toEqual(['c1', 'c1']);
  });

  it("passes the extension's errors on with their code and sentence", async () => {
    const { client } = await setup(() => ({
      ok: false,
      error: { code: 'access-off', message: 'Agent access is turned off.' },
    }));
    const r = await client.callTool({ name: 'list_changes', arguments: {} });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toBeUndefined();
    expect(textOf(r)).toEqual({ error: { code: 'access-off', message: 'Agent access is turned off.' } });
  });

  it('refuses malformed calls before relaying them (AC 9.3)', async () => {
    const { client, chrome } = await setup();
    const wrongType = await client.callTool({ name: 'get_groups', arguments: { groupIds: 'g1' } });
    expect(textOf(wrongType)).toMatchObject({ error: { code: 'invalid', detail: { path: ['groupIds'] } } });
    const tooMany = await client.callTool({
      name: 'get_groups',
      arguments: { groupIds: Array.from({ length: 51 }, (_, i) => `g${i}`) },
    });
    expect(textOf(tooMany)).toMatchObject({ error: { code: 'too-large' } });
    const unknown = await client.callTool({ name: 'delete_everything', arguments: {} });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toMatchObject({ error: { code: 'invalid' } });
    const badOp = await client.callTool({
      name: 'apply_changes',
      arguments: { summary: 'x', ops: [{ op: 'renameGroup', groupId: 'g1' }] },
    });
    expect(textOf(badOp)).toMatchObject({ error: { code: 'invalid', detail: { operation: 1 } } });
    const noArgs = await client.callTool({ name: 'undo_last_change' });
    expect(textOf(noArgs)).toMatchObject({ error: { code: 'invalid' } });
    expect(chrome.relayed).toEqual([]);
  });
});

describe('when things go wrong', () => {
  it('returns not-connected, telling the user to open Chrome, when Chrome is closed (AC 11.1)', async () => {
    const mcp = await mcpClient(paths, () => readSecret(paths.secretFile));
    closers.push(mcp.close);
    const r = await mcp.client.callTool({ name: 'library_overview', arguments: {} });
    const { error } = textOf(r) as { error: { code: string; message: string } };
    expect(error.code).toBe('not-connected');
    expect(error.message).toMatch(/Make sure Chrome is open/);
    expect(error.message).toMatch(/agent access is turned on/);
  });

  it('connects on the next call once Chrome is there', async () => {
    const mcp = await mcpClient(paths, () => readSecret(paths.secretFile));
    closers.push(mcp.close);
    const first = await mcp.client.callTool({ name: 'list_changes', arguments: {} });
    expect(textOf(first)).toMatchObject({ error: { code: 'not-connected' } });
    const chrome = await fakeChrome(paths, await readSecret(paths.secretFile), () => ({
      ok: true,
      result: { changes: [] },
    }));
    closers.push(chrome.close);
    const second = await mcp.client.callTool({ name: 'list_changes', arguments: {} });
    expect(second.structuredContent).toEqual({ changes: [] });
  });

  it('does not resend a change that timed out, and tells the agent to re-read first (AC 11.3)', async () => {
    let silent = true;
    const { client, chrome } = await setup(() => (silent ? 'silent' : { ok: true, result: { changes: [] } }), 60);
    const r = await client.callTool({ name: 'undo_last_change', arguments: { changeId: 'ch1' } });
    const { error } = textOf(r) as { error: { code: string; message: string } };
    expect(error.code).toBe('timeout');
    expect(error.message).toMatch(/may or may not have been applied/);
    expect(error.message).toMatch(/Call library_overview and check the revision/);
    await new Promise((res) => setTimeout(res, 100));
    expect(chrome.relayed.map((x) => x.tool)).toEqual(['undo_last_change']);

    // The next call works; the timed-out one was never sent again.
    silent = false;
    const next = await client.callTool({ name: 'list_changes', arguments: {} });
    expect(next.structuredContent).toEqual({ changes: [] });
    expect(chrome.relayed.map((x) => x.tool)).toEqual(['undo_last_change', 'list_changes']);
  });

  it('says a read timed out without the warning for changes', async () => {
    const { client } = await setup(() => 'silent', 30);
    const r = await client.callTool({ name: 'list_changes', arguments: {} });
    expect(textOf(r)).toEqual({
      error: { code: 'timeout', message: 'Tabula Rasa did not answer within 0 seconds. Try again.' },
    });
  });

  it('turns a missing secret into not-connected with a sentence about installing', async () => {
    const mcp = await mcpClient(paths, () => Promise.reject(new Error('missing')));
    closers.push(mcp.close);
    const r = await mcp.client.callTool({ name: 'list_changes', arguments: {} });
    expect(textOf(r)).toMatchObject({
      error: { code: 'not-connected', message: expect.stringMatching(/Run its installer again/) },
    });
  });

  it('tells waiting calls the connection closed, warning that a change may have happened', async () => {
    const { client, chrome } = await setup(() => 'silent');
    const pending = client.callTool({
      name: 'apply_changes',
      arguments: { summary: 'x', ops: [{ op: 'renameGroup', groupId: 'g1', title: 'y' }] },
    });
    await new Promise((res) => setTimeout(res, 50));
    await chrome.close();
    const r = await pending;
    expect(textOf(r)).toMatchObject({
      error: { code: 'not-connected', message: expect.stringMatching(/may or may not have been applied/) },
    });
    expect(chrome.relayed).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('names the agent from initialization, within limits', () => {
    expect(clientInfo(undefined)).toEqual({ name: 'Unknown agent' });
    expect(clientInfo({ name: '  ' })).toEqual({ name: 'Unknown agent' });
    expect(clientInfo({ name: 'A'.repeat(300), version: '1'.repeat(150) })).toEqual({
      name: 'A'.repeat(200),
      version: '1'.repeat(100),
    });
  });

  it('wraps errors as JSON text', () => {
    expect(errorResult({ code: 'busy', message: 'm' })).toEqual({
      isError: true,
      content: [{ type: 'text', text: '{"error":{"code":"busy","message":"m"}}' }],
    });
  });
});
