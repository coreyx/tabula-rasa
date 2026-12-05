---
status: approved
---

# Agent access: connect after the native messaging permission is granted

The first time a user turns on Agent access, Settings shows "Chrome could not start the connector: chrome.runtime.connectNative is not a function", and only turning access off and on again gets to "Waiting for an agent". This plan makes the first attempt work by itself: the extension notices that Chrome has not yet made the API available, says so plainly, tries again, and connects as soon as the permission takes effect. It also adds the user guide for setting up agent access.

**Related documents**
- [Agent access spec: walkthrough](../mcp-server/walkthrough.md)
- [Agent access spec: design](../mcp-server/design.md)

## User Review Required

> [!IMPORTANT]
> The cause is inferred from the code, not yet confirmed in Chrome. `nativeMessaging` is an optional permission. Settings asks for it with `chrome.permissions.request` and then saves the access level, and the background service worker that is already running calls `chrome.runtime.connectNative` as soon as it sees the saved level. In the one failure seen, Chrome had not yet put `connectNative` on that worker's `chrome.runtime` object, so the call threw a `TypeError`. TASK-1 measures this in real Chrome before the fix is built, and the wording of the fallback (TASK-4) depends on what it finds. See Open Questions.

> [!NOTE]
> No new permission, setting or storage key is added, and nothing changes for users whose first attempt already works. The only visible change is the status text during the short gap, and the connection arriving by itself instead of needing a toggle.

> [!NOTE]
> The user guide (TASK-6) is written for the behavior after this fix, so it does not mention toggling access off and on to get started. It does cover the interim message from TASK-2 in its troubleshooting section.

## Open Questions

1. **If `connectNative` never appears in an already-running worker**, what should the extension do after a few tries? Options: (a) keep retrying and, after the third try, tell the user to reload Tabula Rasa on `chrome://extensions` or to turn access off and on once; (b) call `chrome.runtime.reload()` itself, which restarts the extension but closes its open dashboard and side panel pages. Recommended: (a), because (b) interrupts the user for a rare case. TASK-1 shows whether the question arises at all; if the API appears within a few seconds, TASK-4 is dropped.

## Proposed Changes

### Diagnosis

#### Manual, recorded in the walkthrough

- [x] **TASK-1:** Confirm the cause in real Chrome before changing code. Load the current build in a fresh profile, open the service worker's DevTools console and run `chrome.permissions.remove({ permissions: ['nativeMessaging'] })`, then turn on Agent access from Settings and accept Chrome's prompt. In the console, log `typeof chrome.runtime.connectNative` immediately and again after 1, 5 and 30 seconds, and note whether the error appears and whether the worker's own retry ever succeeds. Repeat once after letting the worker go idle and restart. Record the result in `walkthrough.md`; it decides whether TASK-4 is needed.

### Extension connection

#### [MODIFY] `src/background/agent/__tests__/connection.test.ts`

- [ ] **TASK-2:** Tests written first, failing on the current code.
  - With a `connect` dependency that throws a `TypeError` for a missing `connectNative`, `start()` with access on publishes state `error` and the new "not switched on yet" message (not the raw "is not a function" text), schedules a retry, and a later retry that finds the API connects and reaches `waiting`.
  - A permission-added event for `nativeMessaging` while access is on triggers a connection attempt; the same event while access is `off`, or for another permission, does not.
  - A successful connect clears the message and resets the retry delay, as it does today.

#### [MODIFY] `src/background/agent/connection.ts`

- [ ] **TASK-3:** In `AgentConnection`, make the default `connect` check `typeof chrome.runtime.connectNative === 'function'` first and throw a named `NativeMessagingUnavailable` error when it is missing. In `open()`, catch that error separately from other connect failures: publish `state: 'error'` with the message "Chrome has allowed Tabula Rasa to talk to the connector but hasn't switched it on yet. Trying again…" and call `scheduleRetry()`. Other connect errors keep their current message. Add a public `onPermissionAdded(permissions)` method that calls `checkAgain()` when the level is not `off` and `nativeMessaging` is in the list.
- [ ] **TASK-4:** (Only if TASK-1 shows the API can stay missing.) Count consecutive `NativeMessagingUnavailable` attempts; after the third, change the message to ask the user to reload Tabula Rasa on `chrome://extensions` or turn Agent access off and on once. The count resets on a successful connect and when the level changes. Follow the answer to Open Question 1.

#### [MODIFY] `src/background/main.ts`

- [ ] **TASK-5:** Register `chrome.permissions.onAdded` at the top level of the service worker, next to the other listeners, and forward it to `agentConnection().onPermissionAdded(...)`, so a grant that arrives after the level change still connects without waiting for the retry.

### Documentation

#### [NEW] `docs/agent-access.md`

- [ ] **TASK-6:** A step-by-step guide for people setting up agent access: what it is, what you need, installing the connector, turning access on, adding it to an agent (Claude Code's `claude mcp add` command, the generic `mcpServers` entry and WSL), a first test, access levels, undo and restore, removing it, and troubleshooting keyed on the exact status messages.
  - A first draft already exists at `docs/agent-access.md`, written with this plan at the user's request. It describes the behavior after TASK-2 to TASK-5, so this item is done once the troubleshooting wording matches the final status messages and manual step 5 has been followed from the top.

#### [MODIFY] `README.md` and `CHANGELOG.md`

- [ ] **TASK-7:** In README's Agent access section, point to `docs/agent-access.md` for the step-by-step guide (keep the section's reference material). Add a "Fixed" entry under Unreleased in `CHANGELOG.md`: turning on Agent access for the first time connects without needing to be switched off and on again.

## Verification Plan

### Automated Tests

The unit tests in TASK-2 run in the normal suite and CI. They verify:

1. A missing `connectNative` gives the "not switched on yet" message, not the raw `TypeError` text, and schedules a retry.
2. The retry connects once the API exists, and the status reaches `waiting`.
3. A `nativeMessaging` grant triggers a connection attempt only while access is on.
4. Existing connection behavior (busy, wrong extension, not installed, version mismatch, backoff) is unchanged.

Also run the whole unit suite with `npm run coverage` (the thresholds in the mcp-server spec still apply), `npm run typecheck`, `npm run lint`, `npm run i18n:check`, `npm run build`, and the existing `e2e/agent-access.spec.ts`. The browser test grants the permission before the worker starts, so it can't reproduce this timing; the manual steps below cover it.

### Manual Verification

1. Load the built extension unpacked in a fresh Chrome profile and run the connector installer from `docs/agent-access.md`.
2. Open Settings, Agent access, choose **Read and change** and allow Chrome's prompt. Without touching anything else, the status ends at **Waiting for an agent**. A brief "hasn't switched it on yet" message is acceptable; the raw "is not a function" text is not.
3. Start an agent with the printed configuration: the status reads **Connected** with the agent's name.
4. Turn access off and on again: it still connects.
5. Follow `docs/agent-access.md` from the top on a computer that has never had the connector, and note any step that is unclear or wrong.

## Visual design application

No `design-system.md` or `art-bible.md` applies; the only visible change is one status sentence in the existing Agent access section.
