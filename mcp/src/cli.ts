/**
 * The connector's command line. With no command it is the MCP server an agent starts (`serve`); Chrome starts it
 * with `host`; `status` checks the installation and whether the extension is reachable. Installing and removing the
 * connector are added with the installer.
 */
import { existsSync } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { version as packageVersion } from '../../package.json';
import { startHost } from './host';
import { HostLink } from './link';
import { createLogger } from './log';
import { connectorPaths, currentPlatform, type ConnectorPaths } from './paths';
import { readSecret } from './secret';
import { clientInfo, createServer } from './server';

/** The connector's version: the version of the Tabula Rasa release it is built from. */
export const VERSION = packageVersion;

/** The process around a command, so tests can run commands without touching the real one. */
export interface CliContext {
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
  paths: ConnectorPaths;
  exit: (code: number) => void;
  /** Overrides the link's 30-second limit in tests. */
  timeoutMs?: number;
}

/** The real process. */
export function processContext(): CliContext {
  return {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    paths: connectorPaths(currentPlatform()),
    exit: (code) => process.exit(code),
  };
}

const USAGE = `Usage: tabula-rasa-mcp [command]

Commands:
  serve    Run the MCP server on standard input and output (the default; agents start this)
  host     Run the native messaging host (Chrome starts this)
  status   Check the installation and whether Tabula Rasa is reachable
  help     Show this text
`;

/** Runs one command. Resolves once the command is running (serve, host) or finished (status, help). */
export async function main(argv: string[], ctx: CliContext = processContext()): Promise<void> {
  // Chrome passes the calling extension's origin (and on Windows a window handle) as arguments to the host.
  const command = argv.find((a) => !a.startsWith('chrome-extension://') && !a.startsWith('--parent-window')) ?? 'serve';
  switch (command) {
    case 'serve':
      return serve(ctx);
    case 'host':
      return host(ctx);
    case 'status':
      return status(ctx);
    case 'help':
    case '--help':
    case '-h':
      ctx.stdout.write(USAGE);
      return;
    case '--version':
    case '-v':
      ctx.stdout.write(VERSION + '\n');
      return;
    default:
      ctx.stderr.write(`Unknown command: ${command}\n\n${USAGE}`);
      ctx.exit(2);
  }
}

/** The MCP server: tools over stdio, relayed to the host on the local socket. */
async function serve(ctx: CliContext): Promise<void> {
  // The link asks the server for the agent's name, which is only known once the agent has initialized.
  const link = new HostLink({
    socketPath: ctx.paths.socketPath,
    readSecret: () => readSecret(ctx.paths.secretFile),
    version: VERSION,
    client: () => clientInfo(server.getClientVersion()),
    ...(ctx.timeoutMs ? { timeoutMs: ctx.timeoutMs } : {}),
  });
  const server = createServer(link, VERSION);
  const transport = new StdioServerTransport(ctx.stdin, ctx.stdout);
  // The agent closing stdin ends the session; the transport doesn't notice that by itself.
  ctx.stdin.once('end', () => {
    link.close();
    void server.close().finally(() => ctx.exit(0));
  });
  await server.connect(transport);
}

/** The native messaging host, started by Chrome. */
async function host(ctx: CliContext): Promise<void> {
  const log = createLogger({
    stderr: ctx.stderr,
    file: existsSync(ctx.paths.installDir) ? ctx.paths.logFile : undefined,
  });
  let secret: string;
  try {
    secret = await readSecret(ctx.paths.secretFile);
  } catch (e) {
    log(`Cannot start the host: ${(e as Error).message}`);
    ctx.exit(1);
    return;
  }
  await startHost({
    stdin: ctx.stdin,
    stdout: ctx.stdout,
    socketPath: ctx.paths.socketPath,
    socketDir: ctx.paths.socketDir,
    secret,
    version: VERSION,
    log,
    onExit: ctx.exit,
  });
}

/** Prints what is installed and whether an agent could reach Tabula Rasa right now. Exits 1 when it couldn't. */
async function status(ctx: CliContext): Promise<void> {
  const p = ctx.paths;
  const lines = [
    `Tabula Rasa connector ${VERSION}`,
    `Install folder: ${p.installDir}${existsSync(p.installDir) ? '' : ' (missing)'}`,
  ];
  if (!p.registryKey)
    lines.push(`Chrome registration: ${p.manifestFile}${existsSync(p.manifestFile) ? '' : ' (missing)'}`);
  else
    lines.push(
      `Chrome registration: ${p.registryKey} -> ${p.manifestFile}${existsSync(p.manifestFile) ? '' : ' (manifest missing)'}`,
    );
  lines.push(`Secret: ${existsSync(p.secretFile) ? 'present' : 'missing'}`);
  const link = new HostLink({
    socketPath: p.socketPath,
    readSecret: () => readSecret(p.secretFile),
    version: VERSION,
    client: () => ({ name: 'tabula-rasa-mcp status', version: VERSION }),
    ...(ctx.timeoutMs ? { timeoutMs: ctx.timeoutMs } : {}),
  });
  // A read the user's access level always allows tells whether the whole chain answers.
  const outcome = await link.call('list_changes', { limit: 1 });
  link.close();
  if (outcome.ok) lines.push('Tabula Rasa: reachable');
  else lines.push(`Tabula Rasa: not reachable (${outcome.error.code}). ${outcome.error.message}`);
  ctx.stdout.write(lines.join('\n') + '\n');
  if (!outcome.ok) ctx.exit(1);
}
