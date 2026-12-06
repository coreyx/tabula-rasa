---
status: approved
---

# Agent access: ask for a restart when Chrome hasn't switched on the connector API

The first time a user turns on Agent access, Settings shows "Chrome could not start the connector: chrome.runtime.connectNative is not a function", and only turning access off and on again gets to "Waiting for an agent". The diagnosis in TASK-1 confirmed why: a service worker that starts without the `nativeMessaging` permission never gains `chrome.runtime.connectNative`, even after the permission is granted, so no retry can succeed. This plan makes the extension say so plainly and offer a **Restart Tabula Rasa** button; after the restart it connects by itself. It also adds the user guide for setting up agent access.

**Related documents**
- [Diagnosis and walkthrough](walkthrough.md)
- [Agent access spec: walkthrough](../mcp-server/walkthrough.md)
- [Agent access spec: design](../mcp-server/design.md)

## User Review Required

> [!IMPORTANT]
> The restart reloads the whole extension (`chrome.runtime.reload()`), which closes its open dashboard, side panel and Settings pages. It happens only when the user clicks **Restart Tabula Rasa**, and only on the first enable of a profile (or after the permission was removed). Library data is stored, so nothing is lost. An automatic reload right after the grant was considered and rejected, because it would close the page the user is on without warning.

> [!NOTE]
> Revision of the approved plan, from the TASK-1 result: the worker never gains the API, so the retry with backoff and the `chrome.permissions.onAdded` listener cannot help in this case. TASK-5 (the listener) is withdrawn and its number is not reused. TASK-3 no longer retries for this case. TASK-4, previously a fallback message after three tries, is now the main path: a status with a restart button. TASK-2 and TASK-7 are adjusted to match, and Open Question 1 is settled.

> [!NOTE]
> No new permission, setting or storage key is added, and nothing changes for users whose first attempt already works. If Chrome restarts the idle worker on its own first, the worker starts with the API, the connection succeeds and the restart notice disappears without the user doing anything.

> [!NOTE]
> The user guide (TASK-6) is written for the behavior after this fix. It tells people that Settings may ask for one restart the first time, and has a troubleshooting row for it.

## Open Questions

None at this time. (The earlier question, what to do when the API stays missing, was answered by TASK-1: a restart is needed, offered by a button.)

## Proposed Changes

### Diagnosis

#### Manual, recorded in the walkthrough

- [x] **TASK-1:** Confirm the cause in real Chrome before changing code. Load the current build in a fresh profile, open the service worker's DevTools console and run `chrome.permissions.remove({ permissions: ['nativeMessaging'] })`, then turn on Agent access from Settings and accept Chrome's prompt. In the console, log `typeof chrome.runtime.connectNative` immediately and again after 1, 5 and 30 seconds, and note whether the error appears and whether the worker's own retry ever succeeds. Repeat once after letting the worker go idle and restart. Record the result in `walkthrough.md`; it decides whether TASK-4 is needed.
  - Done: confirmed. The API stays `undefined` for at least 30 seconds after the grant in a worker that started without the permission. See the walkthrough.

### Extension connection

#### [MODIFY] `src/background/agent/__tests__/connection.test.ts`

- [x] **TASK-2:** Tests written first, failing on the current code.
  - With the default `connect` and `chrome.runtime.connectNative` missing, `start()` with access on and the permission granted publishes state `restart-needed` with the restart message (not the raw "is not a function" text) and schedules no retry.
  - With `chrome.runtime.connectNative` present, `start()` still reaches `waiting`, and any other error thrown by `connect` still publishes `error` with "Chrome could not start the connector: …" and schedules a retry, as today.
  - A later `checkAgain()` or level change, once `connectNative` exists, clears the `restart-needed` state and connects.
  - With the permission not granted, the existing "has not granted permission" message is published, not `restart-needed`.

#### [MODIFY] `src/background/agent/connection.ts`

- [x] **TASK-3:** Add `'restart-needed'` to `AgentState` and document it. Make the default `connect` check `typeof chrome.runtime.connectNative === 'function'` first and throw a named `NativeMessagingUnavailable` error when it is missing. In `open()`, catch that error separately from other connect failures: publish `state: 'restart-needed'` with the message "Chrome needs to restart Tabula Rasa to finish turning on agent access." and do **not** call `scheduleRetry()`, since the worker can never gain the API. Other connect errors keep their current message and retry. Comment why in the code: a worker that started without the permission never gets the API.

### Settings

#### [MODIFY] `src/ui/views/AgentAccessSection.tsx`, `public/_locales/en/messages.json`

- [x] **TASK-4:** When the published status is `restart-needed`, show its message and a **Restart Tabula Rasa** button that calls `chrome.runtime.reload()`, in the same place as the other status messages and **Check again**. Add the strings to the message catalogue (the button label, and the line saying open Tabula Rasa pages will close), with fallbacks in the component matching the catalogue. After the restart the worker reads the stored level and connects, so the section then shows **Waiting for an agent**. Add a component test: with state `restart-needed` the button is shown, and pressing it calls `chrome.runtime.reload` once; with any other state it isn't shown. Run `npm run i18n:check`.

### Documentation

#### [NEW] `docs/agent-access.md`

- [x] **TASK-6:** A step-by-step guide for people setting up agent access: what it is, what you need, installing the connector, turning access on (including the one-time restart), adding it to an agent (Claude Code's `claude mcp add` command, the generic `mcpServers` entry and WSL), a first test, access levels, undo and restore, removing it, and troubleshooting keyed on the exact status messages.
  - A first draft already exists at `docs/agent-access.md`, written with the first version of this plan at the user's request. It has been updated for the restart button. This item is done once the troubleshooting wording matches the final status messages and manual step 6 has been followed from the top.

#### [MODIFY] `README.md` and `CHANGELOG.md`

- [x] **TASK-7:** In README's Agent access section, point to `docs/agent-access.md` for the step-by-step guide (keep the section's reference material), and mention the one-time restart in step 3 of "Set up the connector". Add a "Fixed" entry under Unreleased in `CHANGELOG.md`: turning on Agent access for the first time now offers a **Restart Tabula Rasa** button instead of failing with "connectNative is not a function".

## Verification Plan

### Automated Tests

The unit and component tests in TASK-2 and TASK-4 run in the normal suite and CI. They verify:

1. A missing `connectNative` gives the `restart-needed` status and message, not the raw `TypeError` text, and no retry is scheduled.
2. Other connect errors, a missing permission, busy, wrong extension, not installed, version mismatch and backoff behave as before.
3. The restart button is shown only for `restart-needed`, and pressing it calls `chrome.runtime.reload()` once.

Also run the whole unit suite with `npm run coverage` (the thresholds in the mcp-server spec still apply), `npm run typecheck`, `npm run lint`, `npm run i18n:check`, `npm run build`, and the existing `e2e/agent-access.spec.ts`. The browser tests grant the permission before the worker starts, and Playwright can't answer Chrome's prompt, so they can't reproduce this timing; the manual steps below cover it.

### Manual Verification

1. Load the built extension unpacked in a fresh Chrome profile and run the connector installer from `docs/agent-access.md`.
2. Open Settings, Agent access, choose **Read and change** and allow Chrome's prompt.
3. The status shows "Chrome needs to restart Tabula Rasa to finish turning on agent access." with a **Restart Tabula Rasa** button. The raw "is not a function" text never appears.
4. Press the button. Tabula Rasa's open pages close. Reopen Settings: the level is still **Read and change** and the status reads **Waiting for an agent**.
5. Start an agent with the printed configuration: the status reads **Connected** with the agent's name. Turn access off and on again: it still connects with no restart notice.
6. Follow `docs/agent-access.md` from the top on a computer that has never had the connector, and note any step that is unclear or wrong.
7. In a profile that already has the permission granted, enable Agent access: it connects with no restart notice.

## Visual design application

No `design-system.md` or `art-bible.md` applies; the visible change is one status sentence and a button in the existing Agent access section, using the section's existing button style.
