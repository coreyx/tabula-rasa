# Findings: "Waiting for an agent" shows a moment before the connector is listening

## Problem

The agent-access walkthroughs list, as a known issue, that Settings can report "Waiting for an agent" a moment before the connector's socket is listening. The question was whether this is a bug worth fixing: could a user, or an agent, be misled by it.

## Investigation

- Read `mcp/src/host.ts`. `startHost` writes the host's `hello` to Chrome first (line 110, "Chrome reads the host's hello first, so the extension can check the protocol before any request"). Only after that does it create the socket folder, tighten its mode, check for a stale socket file (`isLive`), listen, and set the socket file's mode (lines 226 to 250).
- The extension turns the host's `hello` into `waiting` (`src/background/agent/connection.ts`, `onHello`). So "Waiting for an agent" is published before `listen` has finished. That confirms the report.
- Measured how long the gap lasts, with a throwaway test (deleted afterwards): start a host, and the instant the `hello` reaches the fake Chrome side, try to connect to the socket the way an agent would. 40 runs on each platform.

| Platform | Probes at hello time that failed | Gap between hello and listening |
|---|---|---|
| Windows, named pipe, Node 22 | 40 of 40 (`ENOENT`) | 0.1 to 1.3 ms |
| Linux, socket file, `node:22` container | 40 of 40 (`ENOENT`) | 0.7 to 2.3 ms |

## Root Cause(s)

The order in `startHost` is what makes it possible: the hello is sent before the host is listening. It does happen on every start, but the window is one to two milliseconds.

```mermaid
sequenceDiagram
    participant H as Host
    participant C as Chrome and extension
    participant A as Agent
    H->>C: hello (extension shows Waiting for an agent)
    Note over H: create folder, check stale socket, listen (about 1 to 2 ms)
    H->>H: listening
    A->>H: connects (later: an agent starts when a person asks it to)
```

Nothing can act inside that window. The extension learns the host exists from the same hello, so it can't show the state to a person and have them start an agent in 2 ms. An agent that is already running and retrying would, at worst, see one refused connection and succeed on its next try. The one other visible effect is on a second profile: the extension sees `hello` then `busy`, so it briefly publishes `waiting` and then `busy`. Both are published within the same moment, so the page shows `busy`.

This is not a bug that anyone can hit in practice.

## Recommended Fix

None. Close the follow-up as "not worth fixing".

If it ever does matter, the change would be to send the `hello` after `listen` succeeds (and before `busy` in the busy paths), in `startHost`. It would also change the order the host tests expect (`hello` first, then `busy`), so it is a real edit for no visible gain today. Revisit only if a slow `listen` is seen, for example a stale-socket check that takes long on a network folder.
