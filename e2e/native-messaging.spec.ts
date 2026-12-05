/**
 * Confirms the platform facts the agent access design rests on: the shipped manifest declares
 * `nativeMessaging` as an optional permission Chrome accepts, and the service worker can reach a host
 * registered in the profile's NativeMessagingHosts folder.
 */
import { test, expect } from '@playwright/test';
import { dist, distWithNativeMessaging, ECHO_HOST_NAME, ECHO_HOST_PATH, installHostManifest, launchWithExtension, serviceWorker } from './native-host';

test('the shipped manifest offers nativeMessaging as an optional permission', async () => {
  const { context } = await launchWithExtension(dist);
  try {
    const worker = await serviceWorker(context);
    const extensionId = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/dashboard.html`);
    // permissions.request needs a user gesture, so a click on a test button starts it. Chrome rejects a
    // permission the manifest doesn't declare at once; a declared one shows a prompt, which stays open here.
    // `history` is the control: it isn't declared, so its request must fail, which proves the click counts.
    const request = async (permission: string) => {
      await page.evaluate((p) => {
        const w = window as unknown as { __request?: Record<string, string> };
        w.__request ??= {};
        const button = document.createElement('button');
        button.textContent = 'request ' + p;
        button.addEventListener('click', () => {
          chrome.permissions.request({ permissions: [p as chrome.runtime.ManifestPermission] }).then(
            (granted) => (w.__request![p] = granted ? 'granted' : 'denied'),
            (error: unknown) => (w.__request![p] = 'error: ' + (error instanceof Error ? error.message : String(error))),
          );
        });
        document.body.append(button);
      }, permission);
      await page.getByRole('button', { name: 'request ' + permission }).click();
      await page.waitForTimeout(1500);
      return page.evaluate((p) => (window as unknown as { __request?: Record<string, string> }).__request?.[p], permission);
    };
    expect(await request('history')).toMatch(/^error: .*manifest/);
    expect((await request('nativeMessaging')) ?? 'prompt open').not.toMatch(/^error/);
  } finally {
    await context.close();
  }
});

test('the service worker can reach a native host in the profile', async () => {
  // Only this test needs the host manifest in the profile folder; the others in this file run everywhere.
  test.skip(process.platform === 'win32', 'Chromium on Windows reads host manifests from the registry, not the profile.');
  const { context, userDataDir } = await launchWithExtension(distWithNativeMessaging());
  try {
    const worker = await serviceWorker(context);
    installHostManifest(userDataDir, ECHO_HOST_NAME, ECHO_HOST_PATH, new URL(worker.url()).host);
    const reply = await worker.evaluate(
      (name) =>
        new Promise((resolve, reject) => {
          const port = chrome.runtime.connectNative(name);
          port.onMessage.addListener((message) => {
            resolve(message);
            port.disconnect();
          });
          port.onDisconnect.addListener(() => reject(new Error(chrome.runtime.lastError?.message ?? 'disconnected')));
          port.postMessage({ hello: 'world' });
        }),
      ECHO_HOST_NAME,
    );
    expect(reply).toEqual({ echo: { hello: 'world' } });
  } finally {
    await context.close();
  }
});
