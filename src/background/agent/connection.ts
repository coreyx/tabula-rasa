/**
 * The extension's end of the connector link (REQ-1, REQ-11.0.4). While agent access is on, the service worker keeps
 * one native messaging port open to the connector's host, exchanges `hello` with it, keeps track of the agents the
 * host reports, answers each request with {@link AgentService.handle}, and publishes the link's state in session
 * storage for the Settings screen. With access off no port is open (REQ-1.0.2).
 *
 * Messages the host sends besides hello, client events and requests: a `response` that answers no request and
 * carries an error is the host reporting on itself, either `busy` (another Chrome profile holds the pipe) or
 * `version-mismatch` (the host found the protocols differ). Anything else that doesn't parse is dropped.
 */
import { agentError, checkHello, NATIVE_HOST_NAME, parseMessage, PROTOCOL, type ClientInfo, type ErrorBody, type Message } from '../../agent/protocol';
import { loadSettings, type AgentAccess } from '../../core/settings';
import { accessOff, AgentService, type ToolResponse } from './service';

/** Session storage key the connection publishes its state under. */
export const AGENT_STATUS_KEY = 'agentStatus';

/**
 * `off`: access is off. `not-installed`: Chrome has no host registered under our name. `wrong-extension`: a host is
 * registered but not for this extension. `busy`: another Chrome profile is using the connector. `waiting`: the host
 * is running and no agent is connected. `connected`: at least one agent is. `restart-needed`: the permission is granted
 * but this service worker started without it, so Chrome never gave it `connectNative`; only restarting the extension
 * fixes that. `error`: anything else, with a message.
 */
export type AgentState = 'off' | 'not-installed' | 'wrong-extension' | 'busy' | 'waiting' | 'connected' | 'restart-needed' | 'error';

/** What Settings shows about the link (design decision 7). */
export interface AgentStatus {
  state: AgentState;
  /** Connected agents, by the names they report, oldest first. */
  clients: { name: string; version?: string; since: number }[];
  /** The connector's version, once its hello has arrived. */
  hostVersion?: string;
  /** A sentence for the user when the state needs one. */
  message?: string;
}

/** Chrome's disconnect messages that no retry will fix; the user has to install or reinstall the connector first. */
const NOT_FOUND = 'Specified native messaging host not found.';
const FORBIDDEN = 'Access to the specified native messaging host is forbidden.';

/** Reconnect delays after an unexpected disconnect: 1 s doubling to at most 60 s (design decision 7). */
export const RETRY_MIN_MS = 1000;
export const RETRY_MAX_MS = 60_000;

/** How the connection reaches Chrome and the clock. Tests replace them; the service worker uses the defaults. */
export interface ConnectionDeps {
  service?: AgentService;
  session?: Pick<chrome.storage.StorageArea, 'set'>;
  connect?: (name: string) => chrome.runtime.Port;
  hasPermission?: () => Promise<boolean>;
  /** Runs `fn` after `ms`; returns a function that cancels it. */
  schedule?: (fn: () => void, ms: number) => () => void;
  now?: () => number;
  /** This extension's version, sent in hello. */
  version?: string;
}

const UNKNOWN_CLIENT: ClientInfo = { name: 'Unknown agent' };

/**
 * Thrown by the default `connect` when `chrome.runtime.connectNative` doesn't exist. `nativeMessaging` is an optional
 * permission, and a service worker that started before it was granted never gets the API, even after the grant: it
 * stays undefined for as long as that worker lives (measured in the spec's walkthrough). Retrying can't help; the
 * extension has to start again.
 */
export class NativeMessagingUnavailable extends Error {
  constructor() {
    super('chrome.runtime.connectNative is not available in this service worker.');
    this.name = 'NativeMessagingUnavailable';
  }
}

/** What Settings shows while the extension needs a restart before it can reach the connector. */
const RESTART_NEEDED = 'Chrome needs to restart Tabula Rasa to finish turning on agent access.';

/** Opens a native port, or throws {@link NativeMessagingUnavailable} if this worker never got the API. */
function connectNative(name: string): chrome.runtime.Port {
  if (typeof chrome.runtime.connectNative !== 'function') throw new NativeMessagingUnavailable();
  return chrome.runtime.connectNative(name);
}

export class AgentConnection {
  private readonly service: AgentService;
  private readonly session: Pick<chrome.storage.StorageArea, 'set'>;
  private readonly connect: (name: string) => chrome.runtime.Port;
  private readonly hasPermission: () => Promise<boolean>;
  private readonly schedule: (fn: () => void, ms: number) => () => void;
  private readonly now: () => number;
  private readonly version: string;

  private level: AgentAccess = 'off';
  private port: chrome.runtime.Port | null = null;
  /** Set while access is being turned off: the port stays open only until running requests have answered. */
  private closing = false;
  private clients = new Map<string, ClientInfo & { since: number }>();
  private hostVersion: string | undefined;
  /** The version-mismatch error every request is answered with, once hello showed the protocols differ. */
  private mismatch: ErrorBody | null = null;
  private pending = new Set<Promise<void>>();
  /** Set when the host said another profile holds the pipe: its exit that follows is expected, so no retry. */
  private busy = false;
  private retryDelay = RETRY_MIN_MS;
  private cancelRetry: (() => void) | null = null;
  /** Serializes level changes so a quick Off then On can't leave two ports open. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: ConnectionDeps = {}) {
    this.service = deps.service ?? new AgentService();
    this.session = deps.session ?? chrome.storage.session;
    this.connect = deps.connect ?? connectNative;
    this.hasPermission = deps.hasPermission ?? (() => chrome.permissions.contains({ permissions: ['nativeMessaging'] }));
    this.schedule =
      deps.schedule ??
      ((fn, ms) => {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      });
    this.now = deps.now ?? Date.now;
    this.version = deps.version ?? chrome.runtime.getManifest().version;
  }

  /** True while a port to the host is open. */
  get isOpen(): boolean {
    return this.port !== null;
  }

  /** Reads the access level from settings and connects or stays off to match (service-worker start). */
  async start(): Promise<void> {
    const settings = await loadSettings();
    await this.sync(settings.agentAccess);
  }

  /**
   * Matches the link to an access level: Off closes the port once running requests have answered (REQ-1.0.6); Read
   * only or Read and change opens it if it isn't open. A level change also clears a "not installed" or similar
   * state, so changing the level works as a fresh try.
   */
  sync(level: AgentAccess): Promise<void> {
    const run = this.queue.then(() => this.doSync(level));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** "Check again" in Settings: drops any wait and tries to connect now, if access is on. */
  checkAgain(): Promise<void> {
    return this.sync(this.level);
  }

  private async doSync(level: AgentAccess): Promise<void> {
    const wasOn = this.level !== 'off';
    this.level = level;
    this.stopRetry();
    if (level === 'off') {
      await this.close();
      await this.publish({ state: 'off', clients: [] });
      return;
    }
    // A change between Read only and Read and change needs no new port: every request reads the level afresh.
    if (this.port && wasOn) return;
    await this.open();
  }

  /** Opens the port and says hello. Missing permission is reported instead, since only the user can grant it. */
  private async open(): Promise<void> {
    if (!(await this.hasPermission())) {
      await this.publish({
        state: 'error',
        clients: [],
        message: 'Chrome has not granted Tabula Rasa permission to talk to the connector. Turn agent access off and on again to allow it.',
      });
      return;
    }
    this.mismatch = null;
    this.hostVersion = undefined;
    this.clients.clear();
    let port: chrome.runtime.Port;
    try {
      port = this.connect(NATIVE_HOST_NAME);
    } catch (e) {
      if (e instanceof NativeMessagingUnavailable) {
        // No retry: this worker can never gain the API, so waiting would only hide the problem from the user.
        await this.publish({ state: 'restart-needed', clients: [], message: RESTART_NEEDED });
        return;
      }
      await this.publish({ state: 'error', clients: [], message: `Chrome could not start the connector: ${errorText(e)}` });
      this.scheduleRetry();
      return;
    }
    this.port = port;
    port.onMessage.addListener((msg: unknown) => {
      if (this.port === port) void this.onMessage(port, msg).catch((e) => console.error('Tabula Rasa (agent):', e));
    });
    port.onDisconnect.addListener(() => {
      // Chrome only says why while the disconnect listeners run, so read it now.
      const reason = chrome.runtime.lastError?.message;
      if (this.port === port) void this.onDisconnect(reason);
    });
    port.postMessage({ type: 'hello', protocol: PROTOCOL, side: 'extension', version: this.version, extensionId: chrome.runtime.id });
  }

  /** Lets running requests answer, then closes the port. Requests that arrive meanwhile are refused. */
  private async close(): Promise<void> {
    const port = this.port;
    if (!port) return;
    this.closing = true;
    try {
      await Promise.allSettled([...this.pending]);
      port.disconnect();
    } finally {
      this.closing = false;
      if (this.port === port) this.port = null;
      this.clients.clear();
    }
  }

  private async onMessage(port: chrome.runtime.Port, raw: unknown): Promise<void> {
    const msg = parseMessage(raw);
    if (!msg) return;
    switch (msg.type) {
      case 'hello':
        return this.onHello(msg);
      case 'client':
        return this.onClient(msg);
      case 'request':
        return this.track(this.onRequest(port, msg));
      case 'response':
        return this.onHostReport(msg);
      default:
        return;
    }
  }

  private async onHello(msg: Extract<Message, { type: 'hello' }>): Promise<void> {
    if (msg.side !== 'host') return;
    this.hostVersion = msg.version;
    this.mismatch = checkHello(msg, { side: 'extension' });
    if (this.mismatch) {
      await this.publish({ state: 'error', clients: [], hostVersion: msg.version, message: this.mismatch.message });
      return;
    }
    // A healthy hello means the link works, so the next unexpected drop starts its backoff from the shortest delay.
    this.retryDelay = RETRY_MIN_MS;
    await this.publishClients();
  }

  private async onClient(msg: Extract<Message, { type: 'client' }>): Promise<void> {
    if (msg.event === 'joined') this.clients.set(msg.clientId, { ...(msg.client ?? UNKNOWN_CLIENT), since: this.now() });
    else this.clients.delete(msg.clientId);
    if (!this.mismatch) await this.publishClients();
  }

  /** Answers one request. Every request gets exactly one response, routed back by its id and client id. */
  private async onRequest(port: chrome.runtime.Port, msg: Extract<Message, { type: 'request' }>): Promise<void> {
    let answer: ToolResponse;
    if (this.mismatch) answer = { ok: false, error: this.mismatch };
    else if (this.closing || this.level === 'off') answer = { ok: false, error: accessOff() };
    else {
      const client = (msg.clientId && this.clients.get(msg.clientId)) || UNKNOWN_CLIENT;
      try {
        answer = await this.service.handle(msg.tool, msg.params, { name: client.name, ...(client.version ? { version: client.version } : {}) });
      } catch (e) {
        console.error('Tabula Rasa (agent request):', e);
        answer = { ok: false, error: agentError('invalid', 'The Tabula Rasa extension could not handle the request. Nothing was changed.') };
      }
    }
    const response = answer.ok
      ? { type: 'response', id: msg.id, ...(msg.clientId ? { clientId: msg.clientId } : {}), ok: true, result: answer.result }
      : { type: 'response', id: msg.id, ...(msg.clientId ? { clientId: msg.clientId } : {}), ok: false, error: answer.error };
    try {
      port.postMessage(response);
    } catch {
      // The port closed while the request ran; the connector reports that to the agent itself.
    }
  }

  /** The host reporting on itself rather than answering a request. */
  private async onHostReport(msg: Extract<Message, { type: 'response' }>): Promise<void> {
    if (msg.ok) return;
    if (msg.error.code === 'busy') {
      this.busy = true;
      await this.publish({ state: 'busy', clients: [], message: BUSY });
    } else if (msg.error.code === 'version-mismatch') {
      this.mismatch = msg.error;
      await this.publish({ state: 'error', clients: [], ...(this.hostVersion ? { hostVersion: this.hostVersion } : {}), message: msg.error.message });
    }
  }

  private async onDisconnect(reason: string | undefined): Promise<void> {
    this.port = null;
    this.clients.clear();
    const busy = this.busy;
    this.busy = false;
    if (this.level === 'off') return;
    if (busy) return; // The busy status is already published; "Check again" tries once the other profile is done.
    if (reason === NOT_FOUND) {
      await this.publish({ state: 'not-installed', clients: [] });
      return;
    }
    if (reason === FORBIDDEN) {
      await this.publish({ state: 'wrong-extension', clients: [], message: WRONG_EXTENSION });
      return;
    }
    if (this.mismatch) return; // Retrying can't fix a version mismatch; the status already says which side to update.
    await this.publish({
      state: 'error',
      clients: [],
      message: `The connector stopped${reason ? ` (${reason})` : ''}. Tabula Rasa will try again shortly.`,
    });
    this.scheduleRetry();
  }

  /** Tries again after the current delay, doubling it for next time up to the cap. */
  private scheduleRetry(): void {
    this.stopRetry();
    const delay = this.retryDelay;
    this.retryDelay = Math.min(delay * 2, RETRY_MAX_MS);
    this.cancelRetry = this.schedule(() => {
      this.cancelRetry = null;
      void this.sync(this.level);
    }, delay);
  }

  private stopRetry(): void {
    this.cancelRetry?.();
    this.cancelRetry = null;
  }

  /** Keeps a running request's promise so turning access off can wait for it. */
  private track(p: Promise<void>): Promise<void> {
    this.pending.add(p);
    return p.finally(() => this.pending.delete(p));
  }

  private publishClients(): Promise<void> {
    const clients = [...this.clients.values()].map((c) => ({ name: c.name, ...(c.version ? { version: c.version } : {}), since: c.since }));
    return this.publish({
      state: clients.length ? 'connected' : 'waiting',
      clients,
      ...(this.hostVersion ? { hostVersion: this.hostVersion } : {}),
    });
  }

  private async publish(status: AgentStatus): Promise<void> {
    try {
      await this.session.set({ [AGENT_STATUS_KEY]: status });
    } catch (e) {
      console.warn('Tabula Rasa: could not publish the agent status', e);
    }
  }
}

const BUSY = 'Another Chrome profile is using agent access. Turn it off there, then press Check again.';
const WRONG_EXTENSION = 'The connector is installed for a different copy of Tabula Rasa. Run the install command again with this extension’s ID.';

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

let instance: AgentConnection | null = null;

/** The service worker's one connection, made on first use. */
export function agentConnection(): AgentConnection {
  instance ??= new AgentConnection();
  return instance;
}

/** Replaces the shared connection (tests). */
export function setAgentConnectionForTests(c: AgentConnection | null): void {
  instance = c;
}
