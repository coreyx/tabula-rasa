// @vitest-environment node
/** The installer: what it writes for Chrome and the agent, what a reinstall keeps, and what uninstall removes. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type CliContext } from '../cli';
import {
  BUNDLE_NAME,
  checkExtensionId,
  install,
  launcherPath,
  shellQuote,
  uninstall,
  wslPath,
  type InstallContext,
} from '../install';
import type { ConnectorPaths } from '../paths';
import { readSecret } from '../secret';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
let dir: string;
let paths: ConnectorPaths;
let bundle: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tr-install-'));
  paths = {
    installDir: join(dir, 'home', 'tabula-rasa-mcp'),
    socketDir: join(dir, 'run', 'tabula-rasa'),
    socketPath: join(dir, 'run', 'tabula-rasa', 'tabula-rasa-mcp.sock'),
    secretFile: join(dir, 'home', 'tabula-rasa-mcp', 'secret'),
    logFile: join(dir, 'home', 'tabula-rasa-mcp', 'connector.log'),
    manifestFile: join(dir, 'config', 'NativeMessagingHosts', 'tabula_rasa.mcp.json'),
    registryKey: null,
  };
  // A stand-in for the built bundle that reports the arguments it was started with.
  bundle = join(dir, 'build', BUNDLE_NAME);
  await mkdir(join(dir, 'build'));
  await writeFile(bundle, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** An install context on a temporary folder; `reg` records its calls instead of touching a registry. */
function context(over: Partial<InstallContext> = {}) {
  const regCalls: string[][] = [];
  const out: string[] = [];
  const ctx: InstallContext = {
    paths,
    platform: 'linux',
    bundlePath: bundle,
    nodePath: process.execPath,
    reg: async (args) => {
      regCalls.push(args);
    },
    out: { write: (t: string) => out.push(t) },
    ...over,
  };
  return { ctx, regCalls, text: () => out.join('') };
}

const mode = (p: string) => statSync(p).mode & 0o777;

describe('checkExtensionId', () => {
  it('accepts a Chrome extension ID and explains anything else', () => {
    expect(checkExtensionId(ID)).toEqual({ ok: true, id: ID });
    expect(checkExtensionId(undefined)).toMatchObject({ ok: false, message: expect.stringMatching(/--extension-id/) });
    expect(checkExtensionId('ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP')).toMatchObject({ ok: false });
    expect(checkExtensionId('abcz')).toMatchObject({
      ok: false,
      message: expect.stringMatching(/not a Chrome extension ID/),
    });
  });
});

// Windows has no POSIX file modes and cannot run the POSIX launcher script, so those checks are left out there; the
// rest of each test still runs, and the .cmd launcher has its own test below.
const posix = process.platform !== 'win32';

describe('install', () => {
  it('copies the bundle, writes a launcher that runs it with this Node, and registers only this extension (AC 2.1, 2.2, 2.3)', async () => {
    const { ctx, text } = context();
    await install(ID, ctx);

    const installed = join(paths.installDir, BUNDLE_NAME);
    expect(readFileSync(installed, 'utf8')).toBe(readFileSync(bundle, 'utf8'));
    // The checkout can move or go away: the launcher only names the installed copy.
    await rm(join(dir, 'build'), { recursive: true });

    const launcher = launcherPath(ctx);
    if (posix) expect(mode(launcher)).toBe(0o700);
    if (posix) expect(mode(paths.installDir)).toBe(0o700);
    // Chrome passes the extension's origin; the launcher starts the host role and passes the rest on.
    if (posix) {
      const args = JSON.parse(execFileSync(launcher, [`chrome-extension://${ID}/`]).toString()) as string[];
      expect(args).toEqual(['host', `chrome-extension://${ID}/`]);
    }

    const manifest = JSON.parse(readFileSync(paths.manifestFile, 'utf8')) as Record<string, unknown>;
    expect(manifest).toEqual({
      name: 'tabula_rasa.mcp',
      description: expect.any(String),
      path: launcher,
      type: 'stdio',
      allowed_origins: [`chrome-extension://${ID}/`],
    });

    expect(await readSecret(paths.secretFile)).toMatch(/^[0-9a-f]{64}$/);
    if (posix) expect(mode(paths.secretFile)).toBe(0o600);

    // The agent configuration names this Node and the installed bundle by absolute path (AC 2.4).
    expect(text()).toContain(JSON.stringify(process.execPath));
    expect(text()).toContain(JSON.stringify(installed));
    expect(text()).toMatch(/"tabula-rasa"/);
    expect(text()).not.toMatch(/WSL/);
  });

  it('keeps a valid secret on reinstall and replaces one that is damaged', async () => {
    await install(ID, context().ctx);
    const first = await readSecret(paths.secretFile);
    await install(ID, context().ctx);
    expect(await readSecret(paths.secretFile)).toBe(first);

    await writeFile(paths.secretFile, 'not a secret');
    await install(ID, context().ctx);
    const replaced = await readSecret(paths.secretFile);
    expect(replaced).not.toBe(first);
  });

  it('reinstalls from the installed copy without copying it onto itself', async () => {
    await install(ID, context().ctx);
    const installed = join(paths.installDir, BUNDLE_NAME);
    await install(ID, context({ bundlePath: installed }).ctx);
    expect(readFileSync(installed, 'utf8')).toBe(readFileSync(bundle, 'utf8'));
  });

  it('quotes paths with spaces and quotes in the launcher', async () => {
    expect(shellQuote("/a b/it's")).toBe(`'/a b/it'\\''s'`);
    paths.installDir = join(dir, "it's here", 'tabula-rasa-mcp');
    paths.secretFile = join(paths.installDir, 'secret');
    const { ctx } = context();
    await install(ID, ctx);
    if (posix) expect(JSON.parse(execFileSync(launcherPath(ctx)).toString())).toEqual(['host']);
  });

  it('on Windows writes a .cmd launcher, the registry key and the WSL configuration (AC 2.2, 2.4)', async () => {
    paths.registryKey = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\tabula_rasa.mcp';
    const nodePath = 'C:\\Program Files\\nodejs\\node.exe';
    const { ctx, regCalls, text } = context({ platform: 'win32', nodePath });
    await install(ID, ctx);

    const launcher = launcherPath(ctx);
    expect(launcher.endsWith('tabula-rasa-mcp-host.cmd')).toBe(true);
    expect(readFileSync(launcher, 'utf8')).toBe(`@echo off\r\n"${nodePath}" "%~dp0${BUNDLE_NAME}" host %*\r\n`);
    expect(regCalls).toEqual([['add', paths.registryKey, '/ve', '/t', 'REG_SZ', '/d', paths.manifestFile, '/f']]);
    expect(text()).toMatch(/WSL/);
    expect(text()).toContain(JSON.stringify('/mnt/c/Program Files/nodejs/node.exe'));
  });
});

describe('wslPath', () => {
  it('maps a drive path to /mnt and leaves other paths with forward slashes', () => {
    expect(wslPath('D:\\tools\\node.exe')).toBe('/mnt/d/tools/node.exe');
    expect(wslPath('\\\\server\\share\\node.exe')).toBe('//server/share/node.exe');
  });
});

describe('uninstall', () => {
  it('removes the registration, the install folder and the socket folder (AC 2.5)', async () => {
    await install(ID, context().ctx);
    await mkdir(paths.socketDir!, { recursive: true });
    const { ctx, text } = context();
    await uninstall(ctx);
    for (const p of [paths.manifestFile, paths.installDir, paths.socketDir!]) expect(existsSync(p)).toBe(false);
    expect(text()).toMatch(/Removed the Tabula Rasa connector/);
  });

  it('says when nothing is installed, with the socket in the install folder', async () => {
    paths.socketDir = paths.installDir;
    const { ctx, text } = context();
    await uninstall(ctx);
    expect(text()).toBe('The Tabula Rasa connector is not installed for this user.\n');
  });

  it('on Windows deletes the registry key, and a missing key is not an error', async () => {
    paths.registryKey = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\tabula_rasa.mcp';
    const calls: string[][] = [];
    const { ctx } = context({
      platform: 'win32',
      reg: async (args) => {
        calls.push(args);
        throw new Error('The system was unable to find the specified registry key or value.');
      },
    });
    await expect(uninstall(ctx)).resolves.toBeUndefined();
    expect(calls).toEqual([['delete', paths.registryKey, '/f']]);
  });
});

describe('install and uninstall commands', () => {
  function cli() {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out: string[] = [];
    const err: string[] = [];
    stdout.on('data', (c: Buffer) => out.push(c.toString()));
    stderr.on('data', (c: Buffer) => err.push(c.toString()));
    const exits: number[] = [];
    const ctx: CliContext = {
      stdin: new PassThrough(),
      stdout,
      stderr,
      paths,
      exit: (c) => exits.push(c),
      machine: { platform: 'linux', nodePath: process.execPath, bundlePath: bundle, reg: () => Promise.resolve() },
    };
    return { ctx, out, err, exits };
  }

  it('installs with --extension-id in either form and uninstalls', async () => {
    const a = cli();
    await main(['install', '--extension-id', ID], a.ctx);
    expect(a.exits).toEqual([]);
    expect(existsSync(paths.manifestFile)).toBe(true);
    const b = cli();
    await main(['install', `--extension-id=${ID}`], b.ctx);
    expect(b.exits).toEqual([]);
    const c = cli();
    await main(['uninstall'], c.ctx);
    expect(existsSync(paths.installDir)).toBe(false);
    expect(c.out.join('')).toMatch(/Removed/);
  });

  it('refuses a missing or malformed ID with exit code 2', async () => {
    const missing = cli();
    await main(['install'], missing.ctx);
    expect(missing.exits).toEqual([2]);
    expect(missing.err.join('')).toMatch(/--extension-id/);
    const bad = cli();
    await main(['install', '--extension-id', 'nope'], bad.ctx);
    expect(bad.exits).toEqual([2]);
    expect(existsSync(paths.installDir)).toBe(false);
  });

  it('reports an install that fails with exit code 1', async () => {
    const run = cli();
    run.ctx.machine.bundlePath = join(dir, 'missing.mjs');
    await main(['install', '--extension-id', ID], run.ctx);
    expect(run.exits).toEqual([1]);
    expect(run.err.join('')).toMatch(/Could not install the connector/);
  });
});
