/**
 * Test harness for the connector: a real host on a temporary socket, with Chrome and the extension played by a
 * script that answers relayed requests, and an MCP client talking to a real server over an in-memory transport.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { encodeNative, NativeDecoder } from '../framing';
import { startHost, type Host } from '../host';
import { HostLink } from '../link';
import type { ConnectorPaths } from '../paths';
import { writeSecret } from '../secret';
import { clientInfo, createServer } from '../server';

/** A request as the fake extension sees it. */
export type Relayed = { type: 'request'; id: string; clientId: string; tool: string; params: unknown };
/** The fake extension's answer to one request: a result, an error, or nothing at all (to test timeouts). */
export type Answer = { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } } | 'silent';

/** A temporary install folder with a secret and the paths that point into it. */
export async function tempInstall(): Promise<{ dir: string; paths: ConnectorPaths; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'tr-mcp-'));
  const installDir = join(dir, 'install');
  await mkdir(installDir, { recursive: true });
  const paths: ConnectorPaths = {
    installDir,
    socketDir: join(dir, 'run'),
    socketPath: join(dir, 'run', 'tabula-rasa-mcp.sock'),
    secretFile: join(installDir, 'secret'),
    logFile: join(installDir, 'connector.log'),
    manifestFile: join(dir, 'chrome', 'tabula_rasa.mcp.json'),
    registryKey: null,
  };
  await writeSecret(paths.secretFile);
  return { dir, paths, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Starts a host whose extension answers each request with `answer`, and records what reached it. */
export async function fakeChrome(paths: ConnectorPaths, secret: string, answer: (req: Relayed) => Answer) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const relayed: Relayed[] = [];
  const decoder = new NativeDecoder();
  stdout.on('data', (chunk: Buffer) => {
    for (const msg of decoder.push(chunk) as Relayed[]) {
      if (msg.type !== 'request') continue;
      relayed.push(msg);
      const a = answer(msg);
      if (a !== 'silent') stdin.write(encodeNative({ type: 'response', id: msg.id, clientId: msg.clientId, ...a }));
    }
  });
  const exits: number[] = [];
  const host: Host = await startHost({
    stdin,
    stdout,
    socketPath: paths.socketPath,
    socketDir: paths.socketDir,
    secret,
    version: 'test',
    onExit: (c) => exits.push(c),
  });
  return { host, relayed, exits, stdin, close: () => host.shutdown() };
}

/** An MCP client connected to a real server whose link points at `paths`. */
export async function mcpClient(paths: ConnectorPaths, readSecret: () => Promise<string>, timeoutMs?: number) {
  const link = new HostLink({
    socketPath: paths.socketPath,
    readSecret,
    version: 'test',
    client: () => clientInfo(server.getClientVersion()),
    ...(timeoutMs ? { timeoutMs } : {}),
  });
  const server = createServer(link, 'test');
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'Test agent', version: '2.0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    client,
    link,
    async close() {
      link.close();
      await client.close();
    },
  };
}

/** The JSON a tool result carries as text. */
export function textOf(result: unknown): unknown {
  const content = (result as { content: { type: string; text: string }[] }).content;
  return JSON.parse(content[0].text);
}
