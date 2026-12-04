// @vitest-environment node
/** The connector's command line: serve, host, status and help, run against streams and a temporary install. */
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROTOCOL } from '../../../src/agent/protocol';
import { main, processContext, VERSION, type CliContext } from '../cli';
import { encodeNative, NativeDecoder } from '../framing';
import type { ConnectorPaths } from '../paths';
import { readSecret } from '../secret';
import { fakeChrome, tempInstall } from './harness';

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

/** A command-line context on fresh streams, collecting output and exit codes. */
function context(over: Partial<CliContext> = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const out: Buffer[] = [];
  const err: string[] = [];
  stdout.on('data', (c: Buffer) => out.push(c));
  stderr.on('data', (c: Buffer) => err.push(c.toString()));
  const exits: number[] = [];
  const machine: CliContext['machine'] = {
    platform: 'linux',
    nodePath: '/usr/bin/node',
    bundlePath: 'unused.mjs',
    reg: () => Promise.reject(new Error('reg.exe is Windows only')),
  };
  const ctx: CliContext = {
    stdin,
    stdout,
    stderr,
    paths,
    exit: (c) => exits.push(c),
    timeoutMs: 500,
    machine,
    ...over,
  };
  return { ctx, stdin, out, text: () => Buffer.concat(out).toString(), err, exits };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
}

describe('cli', () => {
  it('prints help and the version, and refuses an unknown command', async () => {
    const help = context();
    await main(['help'], help.ctx);
    expect(help.text()).toMatch(/Usage: tabula-rasa-mcp/);
    const version = context();
    await main(['--version'], version.ctx);
    expect(version.text()).toBe(`${VERSION}\n`);
    expect(VERSION).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
    const unknown = context();
    await main(['frobnicate'], unknown.ctx);
    expect(unknown.exits).toEqual([2]);
    expect(unknown.err.join('')).toMatch(/Unknown command: frobnicate/);
  });

  it('runs the host for Chrome, ignoring the arguments Chrome adds, and exits when Chrome closes stdin', async () => {
    const run = context();
    await main(['host', 'chrome-extension://abc/', '--parent-window=0'], run.ctx);
    const decoder = new NativeDecoder();
    await until(() => run.out.length > 0);
    expect(decoder.push(Buffer.concat(run.out))[0]).toMatchObject({
      type: 'hello',
      side: 'host',
      protocol: PROTOCOL,
      version: VERSION,
    });
    run.stdin.write(encodeNative({ type: 'hello', protocol: PROTOCOL, side: 'extension', version: '1' }));
    run.stdin.end();
    await until(() => run.exits.length === 1);
    expect(run.exits).toEqual([0]);
  });

  it('logs and exits when the host has no secret', async () => {
    await rm(paths.secretFile);
    const run = context();
    await main(['host'], run.ctx);
    expect(run.exits).toEqual([1]);
    expect(run.err.join('')).toMatch(/Cannot start the host/);
    expect(readFileSync(paths.logFile, 'utf8')).toMatch(/Cannot start the host/);
  });

  it('reports what is installed and that Tabula Rasa is not reachable while Chrome is closed', async () => {
    const run = context();
    await main(['status'], run.ctx);
    expect(run.text()).toMatch(new RegExp(`Tabula Rasa connector ${VERSION.replace(/\./g, '\\.')}`));
    expect(run.text()).toMatch(/Chrome registration: .*\(missing\)/);
    expect(run.text()).toMatch(/Secret: present/);
    expect(run.text()).toMatch(/Tabula Rasa: not reachable \(not-connected\)/);
    expect(run.exits).toEqual([1]);

    const windows = context({
      paths: {
        ...paths,
        installDir: paths.installDir + '-gone',
        secretFile: paths.secretFile + '-gone',
        registryKey: 'HKCU\\Software\\X',
      },
    });
    await main(['status'], windows.ctx);
    expect(windows.text()).toMatch(/Install folder: .*\(missing\)/);
    expect(windows.text()).toMatch(/Chrome registration: HKCU\\Software\\X -> .*\(manifest missing\)/);
    expect(windows.text()).toMatch(/Secret: missing/);
  });

  it('reports Tabula Rasa reachable when the extension answers', async () => {
    const chrome = await fakeChrome(paths, await readSecret(paths.secretFile), () => ({
      ok: true,
      result: { changes: [] },
    }));
    closers.push(chrome.close);
    const run = context();
    await main(['status'], run.ctx);
    expect(run.text()).toMatch(/Tabula Rasa: reachable/);
    expect(run.exits).toEqual([]);
    expect(chrome.relayed[0]).toMatchObject({ tool: 'list_changes', params: { limit: 1 } });
  });

  it('serves MCP on stdio by default and leaves when the agent closes stdin', async () => {
    const run = context();
    await main([], run.ctx);
    run.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cli-test', version: '1' } },
      }) + '\n',
    );
    await until(() => run.text().includes('"id":1'));
    const reply = JSON.parse(run.text().trim().split('\n')[0]) as {
      result: { serverInfo: { name: string; version: string } };
    };
    expect(reply.result.serverInfo).toMatchObject({ name: 'tabula-rasa', version: VERSION });
    run.stdin.end();
    await until(() => run.exits.length === 1);
    expect(run.exits).toEqual([0]);
  });

  it('describes the real process', () => {
    const ctx = processContext();
    expect(ctx.stdout).toBe(process.stdout);
    expect(ctx.paths.socketPath).toContain('tabula-rasa-mcp');
  });
});
