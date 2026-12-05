# Walkthrough: Agent access connects after the native messaging permission is granted

This walkthrough is written as the work goes. TASK-1 (diagnosis) is recorded below; the rest is added as the other items are done and at wrap-up.

## Diagnosis (TASK-1)

Run by hand in desktop Chrome with the extension loaded unpacked, reading `typeof chrome.runtime.connectNative` from the service worker's DevTools console.

### Run 1: remove the permission in a worker that already has it

`chrome.permissions.remove({ permissions: ['nativeMessaging'] })` returned `true`, and `chrome.permissions.contains` then returned `false`. Agent access was then turned on from Settings.

| Time | `typeof chrome.runtime.connectNative` |
|---|---|
| 0 ms (right after the removal) | `function` |
| 1 s, 2 s, 5 s, 10 s, 30 s | `function` |
| 8.8 s (`permissions.onAdded` fired for `nativeMessaging`) | `function` |

Result: a worker that started with the permission keeps `connectNative` after the permission is removed, so this run could not show the bug. Status read "Waiting for an agent". It was not the case being investigated.

### Run 2: remove the permission, reload the extension, then enable

The permission was removed (`remove` returned `true`, `contains` returned `false`), Agent access was set to Off, and the extension was reloaded, so the new service worker started without the permission. Agent access was then set to Read only.

| Time | `typeof chrome.runtime.connectNative` |
|---|---|
| 0 ms (new worker, permission not granted) | `undefined` |
| 1 s, 2 s, 5 s, 10 s | `undefined` |
| 11.3 s (`permissions.onAdded` fired for `nativeMessaging`) | `undefined` |
| 30 s | `undefined` |

Settings showed "Chrome could not start the connector: chrome.runtime.connectNative is not a function". The error reproduced. The grant did not come with a visible Chrome prompt in this run, but `onAdded` fired.

### Findings

1. **Confirmed cause.** A service worker that starts without the `nativeMessaging` permission never gains `chrome.runtime.connectNative`, even after the permission is granted. The grant is visible (`permissions.onAdded` fires, `contains` is true), but the API stays `undefined` for at least 30 seconds, and the 1 s to 60 s retry already in `AgentConnection` can never succeed in that worker.
2. **What this means for the plan.** A retry (TASK-3) and a `permissions.onAdded` listener (TASK-5) cannot fix it on their own. The worker has to start again. A worker that starts after the grant should have the API (not measured here). That would explain why switching access off and on worked the first time it was seen: Chrome may have restarted the idle worker in between.
3. **TASK-4 is needed**, and it should be the main path, not a fallback after three tries. See the revision proposed to the user.
