/**
 * The native messaging host role. Chrome starts this process when the extension opens its native port; it relays
 * between that port (native framing on stdin and stdout) and any number of MCP server processes, which reach it
 * over a local Unix socket or named pipe, never a network port (REQ-9.0.1).
 *
 * Each MCP server must say hello and present the install secret before anything is relayed; a connection that
 * doesn't is closed without a reply (REQ-9.0.3, AC 9.2). Requests get the connection's client id on the way to the
 * extension, and the extension's answers are routed back by that id. The host exits when Chrome closes stdin, and
 * tells the extension `busy` and exits when another Chrome profile's host already holds the socket.
 */
import { existsSync } from 'node:fs';
import { chmod, mkdir, unlink } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import type { Readable, Writable } from 'node:stream';
import {
  agentError,
  authSchema,
  checkHello,
  helloSchema,
  parseMessage,
  PROTOCOL,
  type ClientInfo,
  type Hello,
  type Message,
} from '../../src/agent/protocol';
import { encodeLine, encodeNative, LineDecoder, NativeDecoder } from './framing';
import { secretMatches } from './secret';

/** How long a new connection has to say hello and authenticate before it is closed. */
export const AUTH_TIMEOUT_MS = 5000;

/** What the host needs from its surroundings, so tests can run it on streams and a temporary socket. */
export interface HostOptions {
  /** Chrome's side of the native port. */
  stdin: Readable;
  stdout: Writable;
  /** The Unix socket path or Windows pipe name to listen on. */
  socketPath: string;
  /** The folder holding the socket, created with mode 0700; null for a Windows pipe. */
  socketDir: string | null;
  /** The install secret every MCP server must present. */
  secret: string;
  /** The connector's version, sent in the host's hello. */
  version: string;
  /** Called once when the host is done; the CLI exits the process with the code. */
  onExit: (code: number) => void;
  /** Diagnostics go here (stderr and the log file), never to stdout. */
  log?: (message: string) => void;
  authTimeoutMs?: number;
}

/** A running host. */
export interface Host {
  /** The address the server listens on: always a path, never a port. */
  address(): string | null;
  /** Number of MCP servers that have authenticated and are connected. */
  clientCount(): number;
  /** Closes every connection and the socket, removes the socket file and reports exit code `code`. */
  shutdown(code?: number): Promise<void>;
}

/** A connected MCP server, once it has authenticated. */
interface Client {
  id: string;
  socket: Socket;
  info: ClientInfo;
}

const BUSY_MESSAGE =
  'Another Chrome profile is using agent access. Turn agent access off in that profile, then press Check again here.';

/**
 * Starts the host: says hello to the extension, starts reading native messages, and listens on the socket.
 * Resolves once listening, or once it has reported `busy` and exited because another host holds the socket.
 */
export async function startHost(opts: HostOptions): Promise<Host> {
  const log = opts.log ?? ignore;
  const clients = new Map<string, Client>();
  const pending = new Set<Socket>();
  let nextClient = 1;
  let server: Server | null = null;
  let done = false;

  /** Sends one message to the extension. Returns false when it couldn't be framed (too big for Chrome). */
  const toExtension = (msg: Message): boolean => {
    let frame: Buffer;
    try {
      frame = encodeNative(msg);
    } catch (e) {
      log(`Dropped a message to Chrome: ${(e as Error).message}`);
      return false;
    }
    opts.stdout.write(frame);
    return true;
  };

  const shutdown = async (code = 0): Promise<void> => {
    if (done) return;
    done = true;
    for (const s of [...pending, ...[...clients.values()].map((c) => c.socket)]) s.destroy();
    clients.clear();
    pending.clear();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    // Only our own socket file is removed; a Windows pipe disappears with the server.
    if (server && opts.socketDir) await unlink(opts.socketPath).catch(ignore);
    opts.onExit(code);
  };

  // Chrome reads the host's hello first, so the extension can check the protocol before any request.
  toExtension({ type: 'hello', protocol: PROTOCOL, side: 'host', version: opts.version });

  const decoder = new NativeDecoder();
  opts.stdin.on('data', (chunk: Buffer) => {
    let messages: unknown[];
    try {
      messages = decoder.push(chunk);
    } catch (e) {
      // A broken frame means the stream can't be trusted; leave, and the extension reconnects.
      log(`Bad native message from Chrome: ${(e as Error).message}`);
      void shutdown(1);
      return;
    }
    for (const raw of messages) onExtensionMessage(raw);
  });
  // Chrome closes stdin when the port is disconnected or the extension stops: that is the host's cue to leave.
  opts.stdin.on('end', () => void shutdown(0));
  opts.stdin.on('error', () => void shutdown(0));

  function onExtensionMessage(raw: unknown): void {
    const msg = parseMessage(raw);
    if (!msg) return;
    if (msg.type === 'hello') {
      const mismatch = checkHello(msg, { side: 'host' });
      if (mismatch) toExtension({ type: 'response', id: 'host', ok: false, error: mismatch });
      return;
    }
    if (msg.type !== 'response' || !msg.clientId) return;
    const client = clients.get(msg.clientId);
    if (!client) return; // That agent has gone; its answer has nowhere to go.
    const { clientId: _routing, ...answer } = msg;
    client.socket.write(encodeLine(answer));
  }

  function onConnection(socket: Socket): void {
    pending.add(socket);
    const lines = new LineDecoder();
    let hello: Hello | null = null;
    let client: Client | null = null;
    // Anything wrong before authentication ends the connection without a word, so an unauthenticated process
    // learns nothing, not even the protocol version (AC 9.2).
    const drop = () => {
      pending.delete(socket);
      socket.destroy();
    };
    const timer = setTimeout(drop, opts.authTimeoutMs ?? AUTH_TIMEOUT_MS);

    socket.on('data', (chunk: Buffer) => {
      let messages: unknown[];
      try {
        messages = lines.push(chunk);
      } catch {
        drop();
        return;
      }
      for (const raw of messages) {
        if (socket.destroyed) return;
        if (client) onClientMessage(client, raw);
        else if (!hello) {
          const h = helloSchema.safeParse(raw);
          if (!h.success || h.data.side !== 'serve') return drop();
          hello = h.data;
        } else {
          const a = authSchema.safeParse(raw);
          if (!a.success || !secretMatches(a.data.secret, opts.secret)) return drop();
          clearTimeout(timer);
          pending.delete(socket);
          const mismatch = checkHello(hello, { side: 'host' });
          if (mismatch) {
            // Authenticated, so it may hear why it can't go on: which side to update.
            socket.end(encodeLine({ type: 'response', id: 'host', ok: false, error: mismatch }));
            return;
          }
          client = { id: `c${nextClient++}`, socket, info: a.data.client };
          clients.set(client.id, client);
          socket.write(encodeLine({ type: 'hello', protocol: PROTOCOL, side: 'host', version: opts.version }));
          toExtension({ type: 'client', event: 'joined', clientId: client.id, client: client.info });
        }
      }
    });
    // A reset connection is followed by 'close', which does the cleaning up.
    socket.on('error', ignore);
    socket.on('close', () => {
      clearTimeout(timer);
      pending.delete(socket);
      if (client && clients.delete(client.id) && !done)
        toExtension({ type: 'client', event: 'left', clientId: client.id });
    });
  }

  function onClientMessage(client: Client, raw: unknown): void {
    const msg = parseMessage(raw);
    // An MCP server only ever sends requests once it's in; anything else is ignored rather than relayed.
    if (!msg || msg.type !== 'request' || msg.clientId !== undefined) return;
    if (!toExtension({ ...msg, clientId: client.id })) {
      client.socket.write(
        encodeLine({
          type: 'response',
          id: msg.id,
          ok: false,
          error: agentError('too-large', 'The request is too large to pass to Chrome. Split it into smaller requests.'),
        }),
      );
    }
  }

  const host: Host = {
    address: () => {
      const a = server?.address();
      return typeof a === 'string' ? a : null;
    },
    clientCount: () => clients.size,
    shutdown,
  };

  if (opts.socketDir) {
    await mkdir(opts.socketDir, { recursive: true, mode: 0o700 });
    // mkdir leaves an existing folder's mode alone; the socket folder must be the user's alone (AC 9.4).
    await chmod(opts.socketDir, 0o700);
    if (existsSync(opts.socketPath)) {
      if (await isLive(opts.socketPath)) return reportBusy();
      // Left behind by a host that didn't exit cleanly.
      await unlink(opts.socketPath).catch(ignore);
    }
  }

  const srv = createServer(onConnection);
  const failure = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
    srv.once('error', resolve);
    srv.listen(opts.socketPath, () => resolve(null));
  });
  if (failure) {
    log(`Could not listen on ${opts.socketPath}: ${failure.message}`);
    // A Windows pipe in use reports EADDRINUSE: another profile's host has it. Any other failure is reported by
    // leaving, and the extension's retry tries again.
    if (failure.code === 'EADDRINUSE') return reportBusy();
    await shutdown(1);
    return host;
  }
  server = srv;
  if (opts.socketDir) await chmod(opts.socketPath, 0o600);
  server.on('error', (e) => log(`Socket error: ${e.message}`));
  return host;

  async function reportBusy(): Promise<Host> {
    toExtension({ type: 'response', id: 'host', ok: false, error: agentError('busy', BUSY_MESSAGE) });
    // Let the frame reach Chrome before leaving.
    await new Promise<void>((resolve) => opts.stdout.write('', () => resolve()));
    await shutdown(0);
    return host;
  }
}

/** Swallows an error or a log line that has nowhere useful to go. */
function ignore(): void {}

/** Whether something is listening on an existing socket file, as opposed to a file left by a host that crashed. */
function isLive(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect(path);
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
}
