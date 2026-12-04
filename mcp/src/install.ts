/**
 * Installs and removes the connector for the current user (REQ-2), with no administrator rights: copies the bundle
 * to the per-user install folder, writes a launcher that calls Node by its absolute path, registers the native
 * messaging host with Chrome for one extension ID only (REQ-9.0.2), creates the install secret, and prints the MCP
 * configuration to paste into an agent, including the WSL variant on Windows (REQ-2.0.4).
 */
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { NATIVE_HOST_NAME } from '../../src/agent/protocol';
import type { ConnectorPaths } from './paths';
import { readSecret, writeSecret } from './secret';

/** Name of the bundle inside the install folder. */
export const BUNDLE_NAME = 'tabula-rasa-mcp.mjs';
/** Chrome extension IDs are 32 letters from a to p. */
const EXTENSION_ID = /^[a-p]{32}$/;

/** What installing needs from the machine; tests pass a temporary folder and a stand-in for `reg.exe`. */
export interface InstallContext {
  paths: ConnectorPaths;
  platform: NodeJS.Platform;
  /** The bundle that is running now, copied into the install folder. */
  bundlePath: string;
  /** The Node binary running now; the launcher and the agent configuration name it by this absolute path. */
  nodePath: string;
  /** Runs `reg.exe` with these arguments (Windows only). Rejects when it fails. */
  reg: (args: string[]) => Promise<void>;
  out: { write(text: string): unknown };
}

/** The result of checking an extension ID: the ID, or a sentence saying what is wrong. */
export function checkExtensionId(id: string | undefined): { ok: true; id: string } | { ok: false; message: string } {
  if (!id)
    return {
      ok: false,
      message: 'Give the extension ID: install --extension-id <id>. Tabula Rasa settings show it under Agent access.',
    };
  if (!EXTENSION_ID.test(id))
    return {
      ok: false,
      message: `${id} is not a Chrome extension ID. Copy the ID from Tabula Rasa settings, under Agent access.`,
    };
  return { ok: true, id };
}

/** Path of the launcher Chrome starts: a `.cmd` file on Windows, a shell script elsewhere. */
export function launcherPath(ctx: Pick<InstallContext, 'paths' | 'platform'>): string {
  return join(ctx.paths.installDir, ctx.platform === 'win32' ? 'tabula-rasa-mcp-host.cmd' : 'tabula-rasa-mcp-host');
}

/** Installs, or reinstalls over an earlier install. A reinstall keeps the existing secret so running agents stay in. */
export async function install(extensionId: string, ctx: InstallContext): Promise<void> {
  const { paths, platform } = ctx;
  const win = platform === 'win32';
  const bundle = join(paths.installDir, BUNDLE_NAME);
  const launcher = launcherPath(ctx);

  await mkdir(paths.installDir, { recursive: true, mode: 0o700 });
  // The folder holds the secret and may hold the socket, so it must be the user's alone (AC 9.4).
  if (!win) await chmod(paths.installDir, 0o700);
  if (bundle !== ctx.bundlePath) await copyFile(ctx.bundlePath, bundle);

  if (win) {
    // Chrome runs a non-.exe host through cmd.exe, so a .cmd launcher works and can name node.exe exactly.
    await writeFile(launcher, `@echo off\r\n"${ctx.nodePath}" "%~dp0${BUNDLE_NAME}" host %*\r\n`);
  } else {
    await writeFile(launcher, `#!/bin/sh\nexec ${shellQuote(ctx.nodePath)} ${shellQuote(bundle)} host "$@"\n`, {
      mode: 0o700,
    });
    await chmod(launcher, 0o700);
  }

  const manifest = {
    name: NATIVE_HOST_NAME,
    description: 'Tabula Rasa connector for local AI agents',
    path: launcher,
    type: 'stdio',
    // Exactly one extension may start the host (REQ-9.0.2).
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };
  await mkdir(dirname(paths.manifestFile), { recursive: true });
  await writeFile(paths.manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  if (win && paths.registryKey)
    await ctx.reg(['add', paths.registryKey, '/ve', '/t', 'REG_SZ', '/d', paths.manifestFile, '/f']);

  const kept = await readSecret(paths.secretFile).then(
    () => true,
    () => false,
  );
  if (!kept) await writeSecret(paths.secretFile);

  ctx.out.write(
    [
      `Installed the Tabula Rasa connector in ${paths.installDir}`,
      `Registered it with Chrome for extension ${extensionId}.`,
      '',
      "Next, turn on agent access in Tabula Rasa settings, under Agent access. The status there should read 'Waiting for an agent'.",
      '',
      "Then add this to your agent's MCP configuration:",
      '',
      config(ctx.nodePath, bundle),
      '',
      ...(win
        ? [
            'For an agent running inside WSL, with Chrome on Windows, use this instead. WSL starts the Windows Node, so the',
            'connector runs next to Chrome:',
            '',
            config(wslPath(ctx.nodePath), bundle),
            '',
          ]
        : []),
      'To remove the connector later, run: tabula-rasa-mcp uninstall',
      '',
    ].join('\n'),
  );
}

/** Removes the registration and every file the installer wrote (REQ-2.0.5). Safe to run when nothing is installed. */
export async function uninstall(ctx: InstallContext): Promise<void> {
  const { paths, platform } = ctx;
  if (platform === 'win32' && paths.registryKey) {
    // A key that isn't there makes reg.exe fail, which is fine: there's nothing to remove.
    await ctx.reg(['delete', paths.registryKey, '/f']).catch(() => undefined);
  }
  const removed: string[] = [];
  for (const target of [paths.manifestFile, paths.installDir]) {
    if (!existsSync(target)) continue;
    await rm(target, { recursive: true, force: true });
    removed.push(target);
  }
  // A socket folder of our own outside the install folder (in XDG_RUNTIME_DIR) goes too.
  if (paths.socketDir && paths.socketDir !== paths.installDir && existsSync(paths.socketDir)) {
    await rm(paths.socketDir, { recursive: true, force: true });
    removed.push(paths.socketDir);
  }
  ctx.out.write(
    removed.length
      ? `Removed the Tabula Rasa connector:\n${removed.map((r) => `  ${r}`).join('\n')}\nRemove the tabula-rasa entry from your agent's MCP configuration too.\n`
      : 'The Tabula Rasa connector is not installed for this user.\n',
  );
}

/** An MCP client configuration entry, in the `mcpServers` form most agents accept. */
function config(command: string, bundle: string): string {
  return JSON.stringify({ mcpServers: { 'tabula-rasa': { command, args: [bundle] } } }, null, 2);
}

/** A Windows path as WSL sees it, e.g. `C:\Program Files\nodejs\node.exe` → `/mnt/c/Program Files/nodejs/node.exe`. */
export function wslPath(windowsPath: string): string {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(windowsPath);
  if (!m) return windowsPath.replace(/\\/g, '/');
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
}

/** Quotes a path for a POSIX shell script. */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
