/**
 * Agent access in real Chromium (TASK-17): the connector's own installer registers it for the test profile, agent
 * access is turned on in Settings, and an agent drives the library through the MCP SDK client. Checks that the status
 * reaches Connected (AC 2.2), that a batch shows in two open dashboards within a second and the toast's Undo reverts
 * it (AC 8.2, 10.1), and that the overview and a 200-group page answer within 500 ms on 20,000 tabs (AC 3.5).
 *
 * Chromium reads host manifests from the profile's NativeMessagingHosts folder, and the host it starts inherits the
 * browser's environment, so the connector is installed into a temporary home and nothing touches the machine's own.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { benchLibrary } from './bench';
import { distWithNativeMessaging, launchWithExtension, serviceWorker } from './native-host';

const ROOT = resolve(import.meta.dirname, '..');
const BUNDLE = join(ROOT, 'dist-mcp', 'tabula-rasa-mcp.mjs');
// The budgets are for a mid-range laptop; shared CI runners are slower and noisier, as in perf.spec.ts.
const slack = process.env.CI ? 2 : 1;

test.skip(process.platform === 'win32', 'Chromium on Windows reads host manifests from the registry, not the profile.');

test.beforeAll(() => {
  // Build the connector from the current source, so the test never runs a stale bundle.
  execFileSync(
    process.execPath,
    [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '-c', 'vite.mcp.config.ts', '--logLevel', 'error'],
    {
      cwd: ROOT,
      stdio: 'pipe',
    },
  );
});

/** Everything one test starts. */
interface Setup {
  context: BrowserContext;
  extensionId: string;
  env: Record<string, string>;
  clients: Client[];
}

/**
 * A temporary home with Chromium running in it and the connector installed by its own installer, with the manifest
 * the installer wrote placed in the profile, where Chromium looks for it.
 */
async function setup(): Promise<Setup> {
  const home = mkdtempSync(join(tmpdir(), 'tr-e2e-home-'));
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    HOME: home,
    XDG_DATA_HOME: join(home, 'data'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_RUNTIME_DIR: join(home, 'run'),
  };
  mkdirSync(env.XDG_RUNTIME_DIR, { recursive: true, mode: 0o700 });
  const { context, userDataDir } = await launchWithExtension(distWithNativeMessaging(), env);
  const extensionId = new URL((await serviceWorker(context)).url()).host;
  execFileSync(process.execPath, [BUNDLE, 'install', '--extension-id', extensionId], { env, stdio: 'pipe' });
  const manifest = join(env.XDG_CONFIG_HOME, 'google-chrome', 'NativeMessagingHosts', 'tabula_rasa.mcp.json');
  mkdirSync(join(userDataDir, 'NativeMessagingHosts'), { recursive: true });
  copyFileSync(manifest, join(userDataDir, 'NativeMessagingHosts', basename(manifest)));
  return { context, extensionId, env, clients: [] };
}

async function teardown(s: Setup) {
  for (const c of s.clients) await c.close().catch(() => undefined);
  await s.context.close();
}

/** A dashboard page showing all groups. */
async function dashboard(s: Setup, hash = ''): Promise<Page> {
  const page = await s.context.newPage();
  await page.goto(`chrome-extension://${s.extensionId}/dashboard.html${hash}`);
  return page;
}

/** Turns agent access to Read and change in Settings, as the user would, and waits for the host to answer. */
async function turnOn(s: Setup): Promise<Page> {
  const settings = await dashboard(s, '#/settings');
  await settings.getByRole('radio', { name: /^Read and change/ }).check();
  await expect(settings.getByText('Status: Waiting for an agent')).toBeVisible({ timeout: 10_000 });
  return settings;
}

/** An agent that starts the connector as its MCP server, as an agent's MCP configuration does. */
async function agent(s: Setup, name: string): Promise<Client> {
  const client = new Client({ name, version: '1.0' });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [BUNDLE], env: s.env, stderr: 'pipe' }),
  );
  s.clients.push(client);
  return client;
}

/** Calls a tool and returns its typed result, failing the test on an error result. */
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  if (r.isError) throw new Error(`${name} failed: ${(r.content[0] as { text: string }).text}`);
  return r.structuredContent as Record<string, unknown>;
}

/** Calls a tool and returns how long it took, in milliseconds, through both hops. */
async function timed(client: Client, name: string, args: Record<string, unknown> = {}): Promise<number> {
  const t0 = performance.now();
  await call(client, name, args);
  return performance.now() - t0;
}

test('an agent connects, its batch shows in two dashboards, and the toast’s Undo reverts it', async () => {
  test.setTimeout(60_000);
  const s = await setup();
  try {
    const settings = await turnOn(s);
    const client = await agent(s, 'Agent A');
    const { revision } = await call(client, 'library_overview');
    await expect(settings.getByText('Status: Connected: Agent A')).toBeVisible({ timeout: 5000 });

    const pages = [await dashboard(s), await dashboard(s)];
    for (const p of pages) await p.getByRole('navigation', { name: 'Folders' }).waitFor();
    await call(client, 'apply_changes', {
      summary: 'Collect reading',
      expectRevision: revision,
      ops: [
        { op: 'createGroup', title: 'Reading from the agent', tabs: [{ url: 'https://example.com/a', title: 'A' }] },
      ],
    });
    // The change reaches every open page through storage within a second (AC 10.1).
    for (const p of pages) await expect(p.getByText('Reading from the agent')).toBeVisible({ timeout: 1000 });

    const toast = pages[0].getByText('Agent A changed your library: Collect reading');
    await expect(toast).toBeVisible();
    await pages[0].locator('.toast', { has: toast }).getByRole('button', { name: 'Undo' }).click();
    for (const p of pages) await expect(p.getByText('Reading from the agent')).toHaveCount(0);
  } finally {
    await teardown(s);
  }
});

test('the overview and a 200-group page answer within 500 ms on 20,000 tabs', async () => {
  test.setTimeout(90_000);
  const s = await setup();
  try {
    const page = await turnOn(s);
    await page.evaluate(async (d) => {
      await chrome.storage.local.set(d);
    }, benchLibrary());
    const client = await agent(s, 'Agent A');
    // The first call connects and lets the extension read the new library; the timed calls come after it.
    const overview = await call(client, 'library_overview');
    expect(overview.totals).toMatchObject({ groups: 1000, tabs: 20_000 });

    const overviewMs = Math.min(await timed(client, 'library_overview'), await timed(client, 'library_overview'));
    const pageMs = Math.min(
      await timed(client, 'list_groups', { limit: 200 }),
      await timed(client, 'list_groups', { limit: 200 }),
    );
    console.info(`20k tabs: library_overview ${overviewMs.toFixed(0)} ms, list_groups of 200 ${pageMs.toFixed(0)} ms`);
    expect(overviewMs).toBeLessThan(500 * slack);
    expect(pageMs).toBeLessThan(500 * slack);
  } finally {
    await teardown(s);
  }
});
