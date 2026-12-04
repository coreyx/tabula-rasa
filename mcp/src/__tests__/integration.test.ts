// @vitest-environment node
/**
 * The connector end to end, as it ships (TASK-16): the built bundle runs as the native messaging host, as Chrome would
 * start it, with the extension's real connection and agent service on its stdio over a fake Chrome's storage; agents
 * are MCP clients that start the bundle as `serve` over stdio, as an agent would. Covers a read and a batch through
 * both hops, two agents at once (AC 10.3), a connection without the secret (AC 9.2), Chrome closed (AC 11.1), a
 * protocol mismatch (AC 11.2) and no listening ports (AC 9.1).
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FakeStorageArea } from '../../../test/chrome-fake';
import { NATIVE_HOST_NAME, PROTOCOL } from '../../../src/agent/protocol';
import { AGENT_STATUS_KEY, AgentConnection, type AgentStatus } from '../../../src/background/agent/connection';
import { AgentService } from '../../../src/background/agent/service';
import { listAgentLog } from '../../../src/core/agentlog';
import { sample } from '../../../src/core/__tests__/fixtures';
import { SETTINGS_KEY } from '../../../src/core/settings';
import { listSnapshots } from '../../../src/core/snapshots';
import { stateToKeys, Store, UNDO_KEY, type UndoEntry } from '../../../src/core/store';
import { encodeLine, encodeNative, LineDecoder, NativeDecoder } from '../framing';
import { connectorPaths } from '../paths';

const ROOT = resolve(__dirname, '../../..');
const BUNDLE = join(ROOT, 'dist-mcp', 'tabula-rasa-mcp.mjs');
/** Any valid extension ID: the installer only needs one to write the manifest. */
const EXTENSION_ID = 'a'.repeat(32);
/** Starting processes and a build take a while on a slow CI runner. */
const SLOW = 30_000;

// Real Chrome hands stored objects back with their keys sorted, and an agent's read-back has to allow for that.
beforeEach(() => {
  (chrome.storage.local as unknown as FakeStorageArea).sortKeys = true;
});

beforeAll(() => {
  // Build from the current source, so the test never runs against a stale bundle.
  execFileSync(
    process.execPath,
    [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '-c', 'vite.mcp.config.ts', '--logLevel', 'error'],
    {
      cwd: ROOT,
      stdio: 'pipe',
    },
  );
}, 120_000);

/** Everything a test starts, so afterEach can stop it all. */
const running: { children: ChildProcess[]; clients: Client[]; conns: AgentConnection[]; dirs: string[] } = {
  children: [],
  clients: [],
  conns: [],
  dirs: [],
};

afterEach(async () => {
  for (const c of running.clients.splice(0)) await c.close().catch(() => undefined);
  for (const c of running.conns.splice(0)) await c.sync('off').catch(() => undefined);
  for (const p of running.children.splice(0)) p.kill();
  for (const d of running.dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** A home folder of its own, with the connector installed into it by the bundle's own installer. */
async function installedHome() {
  const home = await mkdtemp(join(tmpdir(), 'tr-it-'));
  running.dirs.push(home);
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    HOME: home,
    XDG_DATA_HOME: join(home, 'data'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_RUNTIME_DIR: join(home, 'run'),
  };
  execFileSync(process.execPath, [BUNDLE, 'install', '--extension-id', EXTENSION_ID], { env, stdio: 'pipe' });
  const paths = connectorPaths({ platform: process.platform, home, username: 'user', env });
  return { env, paths, secret: readFileSync(paths.secretFile, 'utf8').trim() };
}

/** A minimal event, enough for the connection's `addListener` and `removeListener` calls. */
function event<A extends unknown[]>() {
  const listeners = new Set<(...args: A) => void>();
  return {
    addListener: (fn: (...args: A) => void) => void listeners.add(fn),
    removeListener: (fn: (...args: A) => void) => void listeners.delete(fn),
    fire: (...args: A) => listeners.forEach((fn) => fn(...args)),
  };
}

/**
 * Plays Chrome's side of native messaging: starts the bundle as the host with the extension's origin as its argument,
 * frames messages on its stdio, and reports its exit as a disconnect, as `chrome.runtime.connectNative` does.
 */
function nativePort(env: Record<string, string>) {
  return (name: string): chrome.runtime.Port => {
    expect(name).toBe(NATIVE_HOST_NAME);
    const child = spawn(process.execPath, [BUNDLE, 'host', `chrome-extension://${EXTENSION_ID}/`], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    running.children.push(child);
    const onMessage = event<[unknown]>();
    const onDisconnect = event<[]>();
    const decoder = new NativeDecoder();
    child.stdout!.on('data', (chunk: Buffer) => {
      for (const msg of decoder.push(chunk)) onMessage.fire(msg);
    });
    child.stdin!.on('error', () => undefined);
    child.once('exit', () => {
      const runtime = chrome.runtime as { lastError?: { message: string } };
      runtime.lastError = { message: 'Native host has exited.' };
      try {
        onDisconnect.fire();
      } finally {
        runtime.lastError = undefined;
      }
    });
    return {
      name,
      onMessage,
      onDisconnect,
      postMessage: (msg: unknown) => void child.stdin!.write(encodeNative(msg)),
      disconnect: () => void child.kill(),
    } as unknown as chrome.runtime.Port;
  };
}

/** The status the extension publishes for Settings. */
async function status(): Promise<AgentStatus | undefined> {
  return (await chrome.storage.session.get(AGENT_STATUS_KEY))[AGENT_STATUS_KEY] as AgentStatus | undefined;
}

/** Polls until `check` passes or the time runs out. */
async function until(check: () => Promise<boolean> | boolean, what: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/**
 * The sample library and the extension with agent access at Read and change, connected to a running host that is
 * listening on its socket. The host says hello to the extension before it starts listening, so both are waited for.
 */
async function extension(env: Record<string, string>, socketPath: string) {
  await chrome.storage.local.set({ ...stateToKeys(sample()), [SETTINGS_KEY]: { agentAccess: 'write' } });
  const store = new Store({ listen: () => () => undefined });
  await store.load();
  const conn = new AgentConnection({
    service: new AgentService({ store }),
    connect: nativePort(env),
    hasPermission: async () => true,
    version: '0.0.0-test',
  });
  running.conns.push(conn);
  await conn.start();
  await until(async () => (await status())?.state === 'waiting', 'the host to say hello');
  await until(() => existsSync(socketPath), 'the host to listen');
  return { store, conn };
}

/** An agent: an MCP client that starts the bundle as its server, as an agent's MCP configuration does. */
async function agent(env: Record<string, string>, name: string) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [BUNDLE], env, stderr: 'pipe' });
  const client = new Client({ name, version: '1.0' });
  await client.connect(transport);
  running.clients.push(client);
  return { client, pid: () => transport.pid };
}

/** A tool call's result, or its error body. */
async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  if (r.isError)
    return { error: JSON.parse((r.content[0] as { text: string }).text).error as { code: string; message: string } };
  return { result: r.structuredContent as Record<string, unknown> };
}

/** Connects to the host's socket as a process that isn't a real MCP server would, and records what it hears. */
function rawSocket(socketPath: string, messages: unknown[]) {
  const socket = connect(socketPath);
  const heard: unknown[] = [];
  const state = { connected: false };
  const lines = new LineDecoder();
  socket.on('data', (chunk: Buffer) => heard.push(...lines.push(chunk)));
  socket.on('error', () => undefined);
  const closed = new Promise<void>((done) => socket.on('close', () => done()));
  socket.once('connect', () => {
    state.connected = true;
    messages.forEach((m) => socket.write(encodeLine(m)));
  });
  return { heard, closed, state };
}

/** Socket inodes a process holds open, from /proc (Linux only). */
function socketInodes(pid: number): Set<string> {
  const inodes = new Set<string>();
  for (const fd of readdirSync(`/proc/${pid}/fd`)) {
    try {
      const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${fd}`));
      if (m) inodes.add(m[1]);
    } catch {
      /* closed while reading */
    }
  }
  return inodes;
}

/** Inodes of every TCP and UDP socket on the machine, over IPv4 and IPv6. */
function inetInodes(): Set<string> {
  const inodes = new Set<string>();
  for (const table of ['tcp', 'tcp6', 'udp', 'udp6']) {
    const file = `/proc/net/${table}`;
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length > 9) inodes.add(cols[9]);
    }
  }
  return inodes;
}

describe.skipIf(process.platform === 'win32')('connector, built bundle end to end', () => {
  it(
    'relays a read and a batch through both hops, snapshotting and logging the batch',
    async () => {
      const { env, paths } = await installedHome();
      const { store } = await extension(env, paths.socketPath);
      const { client } = await agent(env, 'Agent A');

      const overview = await call(client, 'library_overview');
      expect(overview.result?.totals).toEqual({ folders: 3, groups: 4, tabs: 5 });
      await until(async () => (await status())?.state === 'connected', 'the agent to show as connected');
      expect((await status())?.clients.map((c) => c.name)).toEqual(['Agent A']);

      const batch = await call(client, 'apply_changes', {
        summary: 'Add a reading folder',
        expectRevision: overview.result?.revision,
        ops: [{ op: 'createFolder', ref: 'r', name: 'Reading' }],
      });
      expect(batch.error).toBeUndefined();
      await store.refresh();
      expect(Object.values(store.getState().folders).map((f) => f.name)).toContain('Reading');
      const [logged] = await listAgentLog();
      expect(logged).toMatchObject({ client: { name: 'Agent A' }, summary: 'Add a reading folder', result: 'applied' });
      expect((await listSnapshots()).find((m) => m.ts === logged.snapshotTs)).toMatchObject({
        reason: 'agent',
        client: 'Agent A',
        label: 'Add a reading folder',
      });
    },
    SLOW,
  );

  it(
    'applies two agents’ batches in turn, each with its own snapshot and undo entry (AC 10.3)',
    async () => {
      const { env, paths } = await installedHome();
      await extension(env, paths.socketPath);
      const [a, b] = await Promise.all([agent(env, 'Agent A'), agent(env, 'Agent B')]);
      const [ra, rb] = await Promise.all([
        call(a.client, 'apply_changes', { summary: 'From A', ops: [{ op: 'createFolder', name: 'A folder' }] }),
        call(b.client, 'apply_changes', { summary: 'From B', ops: [{ op: 'createFolder', name: 'B folder' }] }),
      ]);
      expect(ra.error).toBeUndefined();
      expect(rb.error).toBeUndefined();
      const ids = [ra.result!.changeId, rb.result!.changeId];
      const log = await listAgentLog();
      expect(log.map((e) => e.client.name).sort()).toEqual(['Agent A', 'Agent B']);
      const snapshots = (await listSnapshots()).filter((m) => m.reason === 'agent');
      expect(snapshots.map((m) => m.client).sort()).toEqual(['Agent A', 'Agent B']);
      const undo = (await chrome.storage.local.get(UNDO_KEY))[UNDO_KEY] as { past: UndoEntry[] };
      expect(
        undo.past
          .map((e) => e.tag)
          .filter(Boolean)
          .sort(),
      ).toEqual([...ids].sort());
    },
    SLOW,
  );

  it(
    'disconnects a process without the secret without a reply, and relays nothing for it (AC 9.2)',
    async () => {
      const { env, paths } = await installedHome();
      await extension(env, paths.socketPath);
      const intruder = rawSocket(paths.socketPath, [
        { type: 'hello', protocol: PROTOCOL, side: 'serve', version: 'x' },
        { type: 'auth', secret: 'not-the-secret', client: { name: 'Intruder' } },
        { type: 'request', id: '1', tool: 'library_overview', params: {} },
      ]);
      await intruder.closed;
      // It reached the host, which hung up on it without a word.
      expect(intruder.state.connected).toBe(true);
      expect(intruder.heard).toEqual([]);
      expect((await status())?.clients).toEqual([]);
      expect(await listAgentLog()).toEqual([]);
    },
    SLOW,
  );

  it(
    'tells the agent to open Chrome when Chrome is closed (AC 11.1)',
    async () => {
      const { env } = await installedHome();
      // No extension and so no host: Chrome isn't running.
      const { client } = await agent(env, 'Agent A');
      const r = await call(client, 'library_overview');
      expect(r.error?.code).toBe('not-connected');
      expect(r.error?.message).toMatch(/Make sure Chrome is open with the Tabula Rasa extension/);
    },
    SLOW,
  );

  it(
    'answers a connector on another protocol version with an error naming both versions (AC 11.2)',
    async () => {
      const { env, paths, secret } = await installedHome();
      await extension(env, paths.socketPath);
      const other = PROTOCOL + 1;
      const older = rawSocket(paths.socketPath, [
        { type: 'hello', protocol: other, side: 'serve', version: '9.9.9' },
        { type: 'auth', secret, client: { name: 'Newer connector' } },
      ]);
      await older.closed;
      expect(older.heard).toHaveLength(1);
      const [reply] = older.heard as { ok: boolean; error: { code: string; message: string } }[];
      expect(reply.ok).toBe(false);
      expect(reply.error.code).toBe('version-mismatch');
      expect(reply.error.message).toContain(`protocol ${PROTOCOL}`);
      expect(reply.error.message).toContain(`protocol ${other}`);
    },
    SLOW,
  );

  it.skipIf(process.platform !== 'linux')(
    'holds no TCP or UDP socket in the host or the server (AC 9.1)',
    async () => {
      const { env, paths } = await installedHome();
      await extension(env, paths.socketPath);
      const { client, pid } = await agent(env, 'Agent A');
      expect((await call(client, 'library_overview')).error).toBeUndefined();
      const host = running.children[0].pid!;
      const inet = inetInodes();
      for (const p of [host, pid()!]) {
        const mine = socketInodes(p);
        expect(mine.size).toBeGreaterThan(0);
        expect([...mine].filter((i) => inet.has(i))).toEqual([]);
      }
    },
    SLOW,
  );
});
