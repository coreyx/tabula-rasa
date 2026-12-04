/**
 * Browser-test helpers for native messaging. Chrome reads user-level host manifests from
 * `<user data dir>/NativeMessagingHosts/` on Linux and macOS, so a test profile can carry its own host
 * without touching the machine's Chrome.
 */
import { chromium, type BrowserContext, type Worker } from '@playwright/test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const dist = resolve(import.meta.dirname, '..', 'dist');
export const ECHO_HOST_NAME = 'tabula_rasa.echo';
export const ECHO_HOST_PATH = resolve(import.meta.dirname, 'hosts', 'echo-host.mjs');

/**
 * Copies the built extension to a temporary folder with `nativeMessaging` moved from optional to required
 * permissions. Playwright can't answer Chrome's permission prompt, so tests that talk to a host need the
 * permission granted at install time; the shipped manifest keeps it optional.
 */
export function distWithNativeMessaging(): string {
  const out = mkdtempSync(join(tmpdir(), 'tr-e2e-dist-'));
  cpSync(dist, out, { recursive: true });
  const manifestPath = join(out, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { permissions: string[]; optional_permissions?: string[] };
  manifest.optional_permissions = (manifest.optional_permissions ?? []).filter((p) => p !== 'nativeMessaging');
  manifest.permissions = [...manifest.permissions, 'nativeMessaging'];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return out;
}

/**
 * Launches Chromium with the given extension folder in a fresh profile, returning the context and its profile folder.
 * `env` is the browser's environment, which the native hosts it starts inherit.
 */
export async function launchWithExtension(
  extensionDir: string,
  env?: Record<string, string>,
): Promise<{ context: BrowserContext; userDataDir: string }> {
  const userDataDir = mkdtempSync(join(tmpdir(), 'tr-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    ...(env ? { env } : {}),
  });
  return { context, userDataDir };
}

/** The extension's service worker, waiting for it to start if it hasn't yet. */
export async function serviceWorker(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
}

/**
 * Registers a native messaging host for one extension in the test profile. Chrome reads host manifests
 * when `connectNative` is called, so this can run after the browser has started.
 */
export function installHostManifest(userDataDir: string, name: string, hostPath: string, extensionId: string): void {
  const folder = join(userDataDir, 'NativeMessagingHosts');
  mkdirSync(folder, { recursive: true });
  const manifest = {
    name,
    description: 'Tabula Rasa test host',
    path: hostPath,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };
  writeFileSync(join(folder, `${name}.json`), JSON.stringify(manifest, null, 2));
}
