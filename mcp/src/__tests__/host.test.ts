// @vitest-environment node
/**
 * The native messaging host: relaying between Chrome's stdio and authenticated MCP servers on a local socket,
 * with no network port (AC 9.1), no reply to a connection without the secret (AC 9.2) and private file modes
 * (AC 9.4).
 */
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROTOCOL } from '../../../src/agent/protocol';
import { encodeLine, encodeNative, LineDecoder, NativeDecoder } from '../framing';
import { startHost, type Host, type HostOptions } from '../host';
import { flatEndpoint, testEndpoint } from './endpoint';

const SECRET = 'ab'.repeat(32);
const linux = process.platform === 'linux';

let dir: string;
let hosts: Host[];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tr-host-'));
  hosts = [];
});
afterEach(async () => {
  for (const h of hosts) await h.shutdown();
  await rm(dir, { recursive: true, force: true });
});

/** Polls until `check` passes or a second has gone by. */
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
}

/** Starts a host on a temporary socket with Chrome's side played by two streams. */
async function setup(over: Partial<HostOptions> = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const toChrome: Record<string, unknown>[] = [];
  const decoder = new NativeDecoder();
  stdout.on('data', (c: Buffer) => toChrome.push(...(decoder.push(c) as Record<string, unknown>[])));
  const exits: number[] = [];
  const logs: string[] = [];
  const opts: HostOptions = {
    stdin,
    stdout,
    ...testEndpoint(dir),
    secret: SECRET,
    version: '1.2.3',
    onExit: (code) => exits.push(code),
    log: (m) => logs.push(m),
    ...over,
  };
  const host = await startHost(opts);
  hosts.push(host);
  /** Chrome sending a message to the host. */
  const fromChrome = (msg: unknown) => stdin.write(encodeNative(msg));
  return { host, opts, stdin, toChrome, fromChrome, exits, logs };
}

/** An MCP server process connecting to the socket. */
async function client(path: string) {
  const socket = await new Promise<Socket>((resolve, reject) => {
    const s = connect(path, () => resolve(s));
    s.once('error', reject);
  });
  const received: Record<string, unknown>[] = [];
  let bytes = 0;
  const lines = new LineDecoder();
  socket.on('data', (c: Buffer) => {
    bytes += c.length;
    received.push(...(lines.push(c) as Record<string, unknown>[]));
  });
  let closed = false;
  socket.on('close', () => (closed = true));
  socket.on('error', () => undefined);
  return {
    socket,
    received,
    bytes: () => bytes,
    closed: () => closed,
    send: (msg: unknown) => socket.write(encodeLine(msg)),
    /** Says hello and authenticates as the named agent. */
    login(name = 'Agent', secret = SECRET, protocol = PROTOCOL) {
      this.send({ type: 'hello', protocol, side: 'serve', version: '1.2.3' });
      this.send({ type: 'auth', secret, client: { name, version: '9' } });
    },
  };
}

describe('host relay', () => {
  it('says hello to Chrome, relays requests tagged with the client id and routes each answer to its own agent', async () => {
    const { host, opts, toChrome, fromChrome } = await setup();
    expect(toChrome[0]).toEqual({ type: 'hello', protocol: PROTOCOL, side: 'host', version: '1.2.3' });
    fromChrome({ type: 'hello', protocol: PROTOCOL, side: 'extension', version: '0.1.0', extensionId: 'x' });

    const a = await client(opts.socketPath);
    const b = await client(opts.socketPath);
    a.login('Claude Code');
    b.login('Other');
    await until(() => host.clientCount() === 2);
    // The host registers a client and then writes its hello, so a client count of two doesn't mean the hello has arrived.
    // Over a slow pipe (the Windows CI runner) it can still be in flight, so wait for it.
    await until(() => a.received.length > 0);
    expect(a.received[0]).toEqual({ type: 'hello', protocol: PROTOCOL, side: 'host', version: '1.2.3' });
    const joined = toChrome.filter((m) => m.type === 'client');
    expect(joined).toEqual([
      { type: 'client', event: 'joined', clientId: 'c1', client: { name: 'Claude Code', version: '9' } },
      { type: 'client', event: 'joined', clientId: 'c2', client: { name: 'Other', version: '9' } },
    ]);

    a.send({ type: 'request', id: 'r1', tool: 'library_overview', params: {} });
    await until(() => toChrome.some((m) => m.type === 'request'));
    expect(toChrome.find((m) => m.type === 'request')).toEqual({
      type: 'request',
      id: 'r1',
      clientId: 'c1',
      tool: 'library_overview',
      params: {},
    });

    fromChrome({ type: 'response', id: 'r1', clientId: 'c1', ok: true, result: { revision: '5' } });
    await until(() => a.received.length === 2);
    expect(a.received[1]).toEqual({ type: 'response', id: 'r1', ok: true, result: { revision: '5' } });
    expect(b.received).toHaveLength(1);

    a.socket.destroy();
    await until(() => toChrome.some((m) => m.event === 'left'));
    expect(toChrome.at(-1)).toEqual({ type: 'client', event: 'left', clientId: 'c1' });
    expect(host.clientCount()).toBe(1);
  });

  it('ignores what an agent may not send and answers that Chrome sends for agents that have gone', async () => {
    const { host, opts, toChrome, fromChrome } = await setup();
    const a = await client(opts.socketPath);
    a.login();
    await until(() => host.clientCount() === 1);
    // A request naming its own client id, a non-request and junk are all dropped.
    a.send({ type: 'request', id: 'r1', clientId: 'c9', tool: 'x', params: {} });
    a.send({ type: 'hello', protocol: PROTOCOL, side: 'serve', version: '1' });
    a.socket.write('junk\n');
    a.send({ type: 'request', id: 'r2', tool: 'list_changes', params: {} });
    await until(() => toChrome.some((m) => m.type === 'request'));
    expect(toChrome.filter((m) => m.type === 'request').map((m) => m.id)).toEqual(['r2']);

    // Answers for no one, answers without a client id and junk from Chrome go nowhere.
    fromChrome({ type: 'response', id: 'r9', clientId: 'c9', ok: true, result: 1 });
    fromChrome({ type: 'response', id: 'r9', ok: true, result: 1 });
    fromChrome({ nonsense: true });
    fromChrome({ type: 'response', id: 'r2', clientId: 'c1', ok: true, result: 2 });
    await until(() => a.received.length === 2);
    expect(a.received[1]).toMatchObject({ id: 'r2' });
  });

  it('answers too-large when a request is too big to pass to Chrome', async () => {
    const { host, opts, toChrome } = await setup();
    const a = await client(opts.socketPath);
    a.login();
    await until(() => host.clientCount() === 1);
    a.send({ type: 'request', id: 'big', tool: 'apply_changes', params: { s: 'x'.repeat(1024 * 1024 + 10) } });
    await until(() => a.received.length === 2);
    expect(a.received[1]).toMatchObject({ type: 'response', id: 'big', ok: false, error: { code: 'too-large' } });
    expect(toChrome.some((m) => m.type === 'request')).toBe(false);
  });
});

describe('host authentication', () => {
  it('closes a connection with the wrong secret without a single byte of reply (AC 9.2)', async () => {
    const { host, opts, toChrome } = await setup();
    const a = await client(opts.socketPath);
    a.login('Intruder', 'cd'.repeat(32));
    a.send({ type: 'request', id: 'r1', tool: 'library_overview', params: {} });
    await until(a.closed);
    expect(a.bytes()).toBe(0);
    expect(host.clientCount()).toBe(0);
    expect(toChrome.filter((m) => m.type !== 'hello')).toEqual([]);
  });

  it('closes connections that skip the hello, claim another side, send junk or overlong lines', async () => {
    const { opts, toChrome } = await setup();
    const skip = await client(opts.socketPath);
    skip.send({ type: 'auth', secret: SECRET, client: { name: 'x' } });
    const side = await client(opts.socketPath);
    side.send({ type: 'hello', protocol: PROTOCOL, side: 'extension', version: '1' });
    const noAuth = await client(opts.socketPath);
    noAuth.send({ type: 'hello', protocol: PROTOCOL, side: 'serve', version: '1' });
    noAuth.send({ type: 'request', id: 'r', tool: 'x', params: {} });
    const junk = await client(opts.socketPath);
    junk.socket.write('junk\n');
    await until(() => skip.closed() && side.closed() && noAuth.closed() && junk.closed());
    for (const c of [skip, side, noAuth, junk]) expect(c.bytes()).toBe(0);
    expect(toChrome).toHaveLength(1);
  });

  it('closes a connection that stays silent past the time limit', async () => {
    const { opts } = await setup({ authTimeoutMs: 30 });
    const a = await client(opts.socketPath);
    await until(a.closed);
    expect(a.bytes()).toBe(0);
  });

  it('tells an authenticated agent on another protocol which side to update, then closes', async () => {
    const { host, opts, toChrome } = await setup();
    const a = await client(opts.socketPath);
    a.login('Old', SECRET, PROTOCOL + 1);
    await until(a.closed);
    expect(a.received).toEqual([
      expect.objectContaining({
        type: 'response',
        id: 'host',
        ok: false,
        error: expect.objectContaining({ code: 'version-mismatch' }),
      }),
    ]);
    expect(host.clientCount()).toBe(0);
    expect(toChrome.some((m) => m.type === 'client')).toBe(false);
  });
});

describe('host lifecycle', () => {
  it('reports a protocol mismatch to the extension, and nothing for a match', async () => {
    const { toChrome, fromChrome } = await setup();
    fromChrome({ type: 'hello', protocol: PROTOCOL, side: 'extension', version: '1' });
    fromChrome({ type: 'hello', protocol: PROTOCOL + 1, side: 'extension', version: '2' });
    await until(() => toChrome.length === 2);
    expect(toChrome[1]).toMatchObject({ type: 'response', id: 'host', ok: false, error: { code: 'version-mismatch' } });
  });

  it('leaves when Chrome closes stdin, disconnecting agents and removing the socket', async () => {
    const { host, opts, stdin, toChrome, exits } = await setup();
    const a = await client(opts.socketPath);
    a.login();
    await until(() => host.clientCount() === 1);
    // Even if the socket file was already removed by hand, leaving still succeeds. (A Windows pipe has no file.)
    if (opts.socketDir) await rm(opts.socketPath);
    stdin.end();
    await until(() => exits.length === 1);
    expect(exits).toEqual([0]);
    await until(a.closed);
    if (opts.socketDir) expect(existsSync(opts.socketPath)).toBe(false);
    // No "left" goes to a Chrome that has already gone.
    expect(toChrome.some((m) => m.event === 'left')).toBe(false);
    await host.shutdown(5);
    expect(exits).toEqual([0]);
  });

  it('leaves with an error on a broken frame or a stdin error', async () => {
    const one = await setup();
    const big = Buffer.alloc(4, 0xff);
    one.stdin.write(big);
    await until(() => one.exits.length === 1);
    expect(one.exits).toEqual([1]);
    expect(one.logs.some((l) => l.includes('Bad native message'))).toBe(true);

    await rm(join(dir, 'sock'), { recursive: true, force: true });
    const two = await setup();
    two.stdin.emit('error', new Error('pipe broke'));
    await until(() => two.exits.length === 1);
  });

  it('reports busy and leaves when another host holds the socket, leaving that host alone', async () => {
    const first = await setup();
    const second = await setup();
    expect(second.toChrome[1]).toMatchObject({ type: 'response', id: 'host', ok: false, error: { code: 'busy' } });
    expect(second.exits).toEqual([0]);
    expect(second.host.address()).toBeNull();
    expect(existsSync(first.opts.socketPath)).toBe(true);
    const a = await client(first.opts.socketPath);
    a.login();
    await until(() => first.host.clientCount() === 1);
  });

  it('reports busy when listening finds the address taken', async () => {
    // A socket path with no folder to manage behaves like a Windows pipe: the listen itself reports it is taken.
    const path = flatEndpoint(dir, 'taken');
    const other = createServer().listen(path);
    await new Promise((r) => other.once('listening', r));
    const { toChrome, exits } = await setup({ socketDir: null, socketPath: path });
    expect(toChrome[1]).toMatchObject({ error: { code: 'busy' } });
    expect(exits).toEqual([0]);
    await new Promise((r) => other.close(r));
  });

  it('leaves with an error when it cannot listen for another reason', async () => {
    const { exits, logs } = await setup({ socketDir: null, socketPath: join(dir, 'missing', 'x.sock') });
    expect(exits).toEqual([1]);
    expect(logs[0]).toMatch(/Could not listen/);
  });

  it('removes a socket file left by a host that crashed, and listens', async () => {
    const socketDir = join(dir, 'sock');
    await mkdir(socketDir, { recursive: true });
    await writeFile(join(socketDir, 'tabula-rasa-mcp.sock'), '');
    // No log function this time: diagnostics are optional.
    const { host, opts } = await setup({ log: undefined });
    expect(host.address()).toBe(opts.socketPath);
  });

  it.runIf(process.platform !== 'win32')(
    'keeps the socket folder private to the user, tightening an existing one (AC 9.4)',
    async () => {
      const socketDir = join(dir, 'sock');
      await mkdir(socketDir, { recursive: true });
      await chmod(socketDir, 0o755);
      const { opts } = await setup();
      expect((await stat(socketDir)).mode & 0o777).toBe(0o700);
      expect((await stat(opts.socketPath)).mode & 0o777).toBe(0o600);
    },
  );

  it('listens on a path, never a network port (AC 9.1)', async () => {
    const before = linux ? listeningInodes() : new Set<string>();
    const { host, opts } = await setup();
    expect(host.address()).toBe(opts.socketPath);
    if (linux) {
      const after = listeningInodes();
      expect([...after].filter((i) => !before.has(i))).toEqual([]);
    }
  });
});

/**
 * Inodes of this process's sockets that are listening on TCP or bound on UDP, read from /proc. Comparing the set
 * before and after starting the host shows the host opened no network port.
 */
function listeningInodes(): Set<string> {
  const mine = new Set<string>();
  for (const fd of readdirSync('/proc/self/fd')) {
    try {
      const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/self/fd/${fd}`));
      if (m) mine.add(m[1]);
    } catch {
      // The descriptor closed while we looked.
    }
  }
  const out = new Set<string>();
  for (const table of ['tcp', 'tcp6', 'udp', 'udp6']) {
    let text: string;
    try {
      text = readFileSync(`/proc/self/net/${table}`, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/);
      // State 0A is TCP LISTEN; any UDP socket bound to a port counts as listening.
      if (cols.length > 9 && (table.startsWith('udp') || cols[3] === '0A') && mine.has(cols[9])) out.add(cols[9]);
    }
  }
  return out;
}
