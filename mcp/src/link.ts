/**
 * The MCP server's side of the local socket: connects to the native messaging host, says hello, presents the install
 * secret, and sends tool calls with a time limit. It connects when a call needs it and forgets the connection when
 * the host goes away, so the next call tries again (REQ-11.0.1). A call that times out or loses its connection is
 * never sent again, since a change may already have been applied (REQ-11.0.2).
 */
import { connect, type Socket } from 'node:net';
import {
  agentError,
  checkHello,
  parseMessage,
  PROTOCOL,
  REQUEST_TIMEOUT_MS,
  TOOL_LEVELS,
  type ClientInfo,
  type ErrorBody,
  type ToolName,
} from '../../src/agent/protocol';
import { encodeLine, LineDecoder } from './framing';

/** What a tool call comes back with: the extension's result, or an error body with a code and a sentence. */
export type CallOutcome = { ok: true; result: unknown } | { ok: false; error: ErrorBody };

/** What the link needs to know to reach the host. */
export interface LinkOptions {
  socketPath: string;
  /** Reads the install secret; it is read on every connect, so a reinstall is picked up without a restart. */
  readSecret: () => Promise<string>;
  /** The connector's version, sent in hello. */
  version: string;
  /** The agent's name and version, from MCP initialization; asked for at connect time. */
  client: () => ClientInfo;
  timeoutMs?: number;
}

/** Said whenever the host can't be reached, so the agent can tell the user what to check. */
export const NOT_CONNECTED =
  "Tabula Rasa isn't reachable. Make sure Chrome is open with the Tabula Rasa extension, and that agent access is turned on in Tabula Rasa settings, under Agent access. Then try again.";

interface Pending {
  resolve: (outcome: CallOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
  tool: ToolName;
}

/** One connection to the host at a time, shared by every tool call from this MCP server. */
export class HostLink {
  private socket: Socket | null = null;
  private connecting: Promise<ErrorBody | null> | null = null;
  private readonly pending = new Map<string, Pending>();
  private nextId = 1;

  constructor(private readonly opts: LinkOptions) {}

  /** Whether the link is connected and authenticated right now. */
  get connected(): boolean {
    return this.socket !== null;
  }

  /** Sends one tool call and waits for its answer, connecting first if needed. */
  async call(tool: ToolName, params: unknown): Promise<CallOutcome> {
    const failed = await this.ensureConnected();
    if (failed) return { ok: false, error: failed };
    const socket = this.socket!;
    const id = String(this.nextId++);
    return new Promise<CallOutcome>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: timedOut(tool, this.opts.timeoutMs ?? REQUEST_TIMEOUT_MS) });
      }, this.opts.timeoutMs ?? REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, timer, tool });
      socket.write(encodeLine({ type: 'request', id, tool, params }));
    });
  }

  /** Closes the connection; calls still waiting get `not-connected`. */
  close(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.destroy();
    this.dropped();
  }

  /** Connects and authenticates unless already connected. Returns the error when that fails. */
  private ensureConnected(): Promise<ErrorBody | null> {
    if (this.socket) return Promise.resolve(null);
    // Calls made while a connection is being set up wait for the same attempt.
    this.connecting ??= this.open().finally(() => (this.connecting = null));
    return this.connecting;
  }

  private async open(): Promise<ErrorBody | null> {
    let secret: string;
    try {
      secret = await this.opts.readSecret();
    } catch {
      return agentError(
        'not-connected',
        'The Tabula Rasa connector is not installed for this user, or its secret file is missing. Run its installer again, then try again.',
      );
    }
    return new Promise<ErrorBody | null>((resolve) => {
      const socket = connect(this.opts.socketPath);
      const lines = new LineDecoder();
      let settled = false;
      const settle = (error: ErrorBody | null) => {
        if (settled) return;
        settled = true;
        if (error) socket.destroy();
        else this.socket = socket;
        resolve(error);
      };
      socket.once('connect', () => {
        socket.write(encodeLine({ type: 'hello', protocol: PROTOCOL, side: 'serve', version: this.opts.version }));
        socket.write(encodeLine({ type: 'auth', secret, client: this.opts.client() }));
      });
      socket.on('data', (chunk: Buffer) => {
        let messages: unknown[];
        try {
          messages = lines.push(chunk);
        } catch {
          socket.destroy();
          return;
        }
        for (const raw of messages) {
          const msg = parseMessage(raw);
          if (!msg) continue;
          if (!settled) {
            // Before the host's hello, the only other thing it says is why it won't serve us.
            if (msg.type === 'hello') settle(checkHello(msg, { side: 'serve' }));
            else if (msg.type === 'response' && !msg.ok) settle(msg.error);
          } else if (msg.type === 'response')
            this.answer(msg.id, msg.ok ? { ok: true, result: msg.result } : { ok: false, error: msg.error });
        }
      });
      socket.on('error', () => undefined);
      socket.on('close', () => {
        // Closed before the hello: no host there, or it refused the secret without a word.
        settle(agentError('not-connected', NOT_CONNECTED));
        if (this.socket === socket) {
          this.socket = null;
          this.dropped();
        }
      });
    });
  }

  private answer(id: string, outcome: CallOutcome): void {
    const p = this.pending.get(id);
    // An answer for a call that already timed out has nowhere to go; the agent was told to check the revision.
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.resolve(outcome);
  }

  /** The connection went away: every waiting call learns that, and none is sent again. */
  private dropped(): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.resolve({ ok: false, error: lostMidCall(p.tool) });
    }
  }
}

/** Whether a tool can change the library, so its error must say the change may have happened. */
function changes(tool: ToolName): boolean {
  return TOOL_LEVELS[tool] === 'write';
}

const CHECK_FIRST =
  'Call library_overview and check the revision before trying again; do not repeat the change blindly.';

function timedOut(tool: ToolName, ms: number): ErrorBody {
  const seconds = Math.round(ms / 1000);
  return agentError(
    'timeout',
    changes(tool)
      ? `Tabula Rasa did not answer within ${seconds} seconds, so the change may or may not have been applied. ${CHECK_FIRST}`
      : `Tabula Rasa did not answer within ${seconds} seconds. Try again.`,
  );
}

function lostMidCall(tool: ToolName): ErrorBody {
  return agentError(
    'not-connected',
    changes(tool)
      ? `The connection to Tabula Rasa closed during the call, so the change may or may not have been applied. ${CHECK_FIRST}`
      : NOT_CONNECTED,
  );
}
