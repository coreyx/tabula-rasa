/** The connector link: hello, agents joining and leaving, requests, status in session storage, and backoff (REQ-1, REQ-11). */
import { describe, expect, it } from 'vitest';
import type { ChromeFake, FakeNativePort } from '../../../../test/chrome-fake';
import { NATIVE_HOST_NAME, PROTOCOL } from '../../../agent/protocol';
import { SETTINGS_KEY, type AgentAccess } from '../../../core/settings';
import { stateToKeys, Store, type KeyValues } from '../../../core/store';
import { sample } from '../../../core/__tests__/fixtures';
import { onSettingsChanged } from '../../main';
import { AGENT_STATUS_KEY, AgentConnection, agentConnection, RETRY_MAX_MS, setAgentConnectionForTests, type AgentStatus } from '../connection';
import { AgentService } from '../service';

const fake = () => chrome as unknown as ChromeFake;
const status = () => (chrome.storage.session as unknown as { data: KeyValues }).data[AGENT_STATUS_KEY] as AgentStatus;
const port = () => fake()._nativePorts.at(-1)!;
const flush = () => new Promise((r) => setTimeout(r, 0));
const hostHello = (protocol = PROTOCOL) => ({ type: 'hello', protocol, side: 'host', version: '0.2.0' });

/** A connection over the sample library with access at `level`, a manual clock for retries and the permission granted. */
async function setup(level: AgentAccess = 'write', granted = true) {
  await chrome.storage.local.set({ ...stateToKeys(sample()), [SETTINGS_KEY]: { agentAccess: level } });
  if (granted) fake().permissions._granted.add('nativeMessaging');
  const store = new Store({ listen: () => () => undefined });
  await store.load();
  const timers: { fn: () => void; ms: number }[] = [];
  const conn = new AgentConnection({
    service: new AgentService({ store }),
    schedule: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return () => timers.splice(timers.indexOf(t), 1);
    },
    now: () => 1000,
    version: '0.9.0',
  });
  return { conn, store, timers };
}

/** Sends a request from the host and waits for the extension's response to it. */
async function ask(p: FakeNativePort, id: string, tool: string, params: unknown = {}, clientId?: string) {
  await p._fromHost({ type: 'request', id, tool, params, ...(clientId ? { clientId } : {}) });
  for (let i = 0; i < 50; i++) {
    const r = p.sent.find((m) => (m as { type: string; id?: string }).type === 'response' && (m as { id: string }).id === id);
    if (r) return r as { ok: boolean; result?: unknown; error?: { code: string; message: string }; clientId?: string };
    await flush();
  }
  throw new Error('no response to ' + id);
}

describe('AgentConnection', () => {
  it('opens no port and reports off while access is off (AC 1.1)', async () => {
    const { conn } = await setup('off');
    await conn.start();
    expect(fake()._nativePorts).toHaveLength(0);
    expect(status()).toEqual({ state: 'off', clients: [] });
  });

  it('says hello, then moves from waiting to connected as agents join and leave (AC 1.4)', async () => {
    const { conn } = await setup();
    await conn.start();
    expect(port().name).toBe(NATIVE_HOST_NAME);
    expect(port().sent[0]).toEqual({ type: 'hello', protocol: PROTOCOL, side: 'extension', version: '0.9.0', extensionId: chrome.runtime.id });
    await port()._fromHost(hostHello());
    expect(status()).toEqual({ state: 'waiting', clients: [], hostVersion: '0.2.0' });
    await port()._fromHost({ type: 'client', event: 'joined', clientId: 'c1', client: { name: 'Claude Code', version: '2.1' } });
    expect(status()).toEqual({ state: 'connected', clients: [{ name: 'Claude Code', version: '2.1', since: 1000 }], hostVersion: '0.2.0' });
    await port()._fromHost({ type: 'client', event: 'joined', clientId: 'c2' });
    expect(status().clients.map((c) => c.name)).toEqual(['Claude Code', 'Unknown agent']);
    await port()._fromHost({ type: 'client', event: 'left', clientId: 'c1' });
    await port()._fromHost({ type: 'client', event: 'left', clientId: 'c2' });
    expect(status().state).toBe('waiting');
  });

  it('answers requests with the tool result, routed back by id and client id, named by the agent', async () => {
    const { conn } = await setup();
    await conn.start();
    await port()._fromHost(hostHello());
    await port()._fromHost({ type: 'client', event: 'joined', clientId: 'c1', client: { name: 'Claude Code' } });
    const read = await ask(port(), 'r1', 'library_overview', {}, 'c1');
    expect(read).toMatchObject({ type: 'response', id: 'r1', clientId: 'c1', ok: true });
    expect((read.result as { totals: { groups: number } }).totals.groups).toBe(4);
    const change = await ask(port(), 'r2', 'apply_changes', { summary: 'Rename', ops: [{ op: 'renameGroup', groupId: 'g1', title: 'New' }] }, 'c1');
    expect(change.ok).toBe(true);
    const log = await ask(port(), 'r3', 'list_changes');
    expect((log.result as { changes: { client: { name: string } }[] }).changes[0].client.name).toBe('Claude Code');
    const bad = await ask(port(), 'r4', 'nope');
    expect(bad).toMatchObject({ ok: false, error: { code: 'invalid' } });
    expect(bad.clientId).toBeUndefined();
  });

  it('drops messages that are not protocol messages', async () => {
    const { conn } = await setup();
    await conn.start();
    await port()._fromHost({ type: 'eval', code: 'alert(1)' });
    await port()._fromHost('junk');
    await port()._fromHost({ type: 'hello', protocol: PROTOCOL, side: 'serve', version: '1' });
    await port()._fromHost({ type: 'response', id: 'x', ok: true, result: 1 });
    expect(port().sent).toHaveLength(1);
    expect(status()).toBeUndefined();
  });

  it('answers every request with an error naming both versions when the protocols differ (AC 11.2)', async () => {
    const { conn, timers } = await setup();
    await conn.start();
    await port()._fromHost(hostHello(PROTOCOL + 1));
    expect(status()).toMatchObject({ state: 'error', hostVersion: '0.2.0' });
    expect(status().message).toContain(`protocol ${PROTOCOL}`);
    expect(status().message).toContain(`protocol ${PROTOCOL + 1}`);
    expect(status().message).toContain('Update the Tabula Rasa extension');
    const r = await ask(port(), 'r1', 'library_overview');
    expect(r.error).toMatchObject({ code: 'version-mismatch' });
    // A join during a mismatch doesn't hide the error, and a drop isn't retried since retrying can't fix it.
    await port()._fromHost({ type: 'client', event: 'joined', clientId: 'c1' });
    expect(status().state).toBe('error');
    await port()._hostDisconnect('Native host has exited.');
    expect(timers).toHaveLength(0);
  });

  it('takes a version mismatch the host found itself', async () => {
    const { conn } = await setup();
    await conn.start();
    await port()._fromHost(hostHello());
    await port()._fromHost({ type: 'response', id: 'host', ok: false, error: { code: 'version-mismatch', message: 'Update the connector.' } });
    expect(status()).toEqual({ state: 'error', clients: [], hostVersion: '0.2.0', message: 'Update the connector.' });
    const r = await ask(port(), 'r1', 'library_overview');
    expect(r.error?.code).toBe('version-mismatch');
  });

  it('reports a connector that is not installed, and tries again only on Check again or a level change', async () => {
    const { conn, timers } = await setup();
    await conn.start();
    await port()._hostDisconnect('Specified native messaging host not found.');
    expect(status()).toEqual({ state: 'not-installed', clients: [] });
    expect(timers).toHaveLength(0);
    expect(conn.isOpen).toBe(false);
    await conn.checkAgain();
    expect(fake()._nativePorts).toHaveLength(2);
    await port()._fromHost(hostHello());
    expect(status().state).toBe('waiting');
  });

  it('reports a connector installed for another extension', async () => {
    const { conn, timers } = await setup();
    await conn.start();
    await port()._hostDisconnect('Access to the specified native messaging host is forbidden.');
    expect(status().state).toBe('wrong-extension');
    expect(status().message).toContain('install command');
    expect(timers).toHaveLength(0);
  });

  it('reports another Chrome profile using the connector, without retrying', async () => {
    const { conn, timers } = await setup();
    await conn.start();
    await port()._fromHost(hostHello());
    await port()._fromHost({ type: 'response', id: 'host', ok: false, error: { code: 'busy', message: 'Pipe in use.' } });
    await port()._hostDisconnect('Native host has exited.');
    expect(status().state).toBe('busy');
    expect(status().message).toContain('Another Chrome profile');
    expect(timers).toHaveLength(0);
  });

  it('retries other disconnects with a backoff from 1 s doubling to 60 s, reset by a healthy hello', async () => {
    const { conn, timers } = await setup();
    await conn.start();
    const delays: number[] = [];
    for (let i = 0; i < 8; i++) {
      await port()._hostDisconnect('Native host has exited.');
      expect(status().state).toBe('error');
      expect(status().message).toContain('Native host has exited.');
      const t = timers.shift()!;
      delays.push(t.ms);
      t.fn();
      await flush();
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, RETRY_MAX_MS, RETRY_MAX_MS]);
    expect(fake()._nativePorts).toHaveLength(9);
    await port()._fromHost(hostHello());
    await port()._hostDisconnect();
    expect(status().message).toBe('The connector stopped. Tabula Rasa will try again shortly.');
    expect(timers[0].ms).toBe(1000);
  });

  it('reports a missing permission instead of connecting', async () => {
    const { conn } = await setup('read', false);
    await conn.start();
    expect(fake()._nativePorts).toHaveLength(0);
    expect(status()).toMatchObject({ state: 'error' });
    expect(status().message).toContain('permission');
  });

  it('retries when Chrome refuses to start the connector at all', async () => {
    await setup();
    let calls = 0;
    const timers: number[] = [];
    const conn = new AgentConnection({
      connect: () => {
        calls++;
        throw new Error('Invalid native messaging host name');
      },
      schedule: (_fn, ms) => {
        timers.push(ms);
        return () => undefined;
      },
    });
    await conn.sync('read');
    expect(calls).toBe(1);
    expect(status().message).toContain('Invalid native messaging host name');
    expect(timers).toEqual([1000]);
  });

  it('keeps one port when the level moves between Read only and Read and change', async () => {
    const { conn } = await setup('read');
    await conn.start();
    await conn.sync('write');
    expect(fake()._nativePorts).toHaveLength(1);
    expect(conn.isOpen).toBe(true);
  });

  it('turning access off answers queued and later requests with access-off, then closes the port (AC 1.5)', async () => {
    const { conn, timers } = await setup();
    await conn.start();
    const p = port();
    await p._fromHost(hostHello());
    await p._fromHost({ type: 'client', event: 'joined', clientId: 'c1', client: { name: 'Agent' } });
    // A change is queued but hasn't started its access check when access goes off.
    void p._fromHost({ type: 'request', id: 'r1', clientId: 'c1', tool: 'apply_changes', params: { summary: 'x', ops: [{ op: 'renameGroup', groupId: 'g1', title: 'Late' }] } });
    await chrome.storage.local.set({ [SETTINGS_KEY]: { agentAccess: 'off' } });
    const off = conn.sync('off');
    await p._fromHost({ type: 'request', id: 'r2', clientId: 'c1', tool: 'library_overview', params: {} });
    await off;
    const sent = p.sent as { id?: string; ok?: boolean; error?: { code: string } }[];
    expect(sent.find((m) => m.id === 'r1')?.error?.code).toBe('access-off');
    expect(sent.find((m) => m.id === 'r2')?.error?.code).toBe('access-off');
    expect(p.connected).toBe(false);
    expect(conn.isOpen).toBe(false);
    expect(status()).toEqual({ state: 'off', clients: [] });
    // A drop reported after Off schedules nothing.
    await p._hostDisconnect('Native host has exited.');
    expect(timers).toHaveLength(0);
  });

  it('turning access off waits for a request already running and sends its answer before closing', async () => {
    await setup();
    let finish!: () => void;
    const service = {
      handle: () => new Promise((resolve) => (finish = () => resolve({ ok: true, result: { done: true } }))),
    } as unknown as AgentService;
    const conn = new AgentConnection({ service });
    await conn.sync('write');
    const p = port();
    void p._fromHost({ type: 'request', id: 'r1', tool: 'apply_changes', params: {} });
    await flush();
    let closed = false;
    const off = conn.sync('off').then(() => (closed = true));
    await flush();
    expect(closed).toBe(false);
    expect(p.connected).toBe(true);
    finish();
    await off;
    expect(p.sent.at(-1)).toEqual({ type: 'response', id: 'r1', ok: true, result: { done: true } });
    expect(p.connected).toBe(false);
  });

  /**
   * Runs `fn` with `chrome.runtime.connectNative` missing, as in a service worker that started before Chrome granted
   * `nativeMessaging`: such a worker never gains the API, even once the permission arrives (spec walkthrough, TASK-1).
   */
  async function withoutConnectNative<T>(fn: (restore: () => void) => Promise<T>): Promise<T> {
    const runtime = chrome.runtime as unknown as { connectNative?: unknown };
    const saved = runtime.connectNative;
    delete runtime.connectNative;
    const restore = () => {
      runtime.connectNative = saved;
    };
    try {
      return await fn(restore);
    } finally {
      restore();
    }
  }

  it('asks for a restart, without retrying, when the permission is granted but connectNative is missing', async () => {
    const { conn, timers } = await setup();
    await withoutConnectNative(async () => {
      await conn.start();
    });
    expect(fake()._nativePorts).toHaveLength(0);
    expect(status().state).toBe('restart-needed');
    expect(status().message).toContain('restart');
    expect(status().message).not.toContain('is not a function');
    // No retry: this worker can never gain the API, so waiting would only hide the problem.
    expect(timers).toHaveLength(0);
  });

  it('connects and leaves the restart notice once connectNative exists (a restarted worker, or Check again)', async () => {
    const { conn } = await setup();
    await withoutConnectNative(async (restore) => {
      await conn.start();
      expect(status().state).toBe('restart-needed');
      restore();
      await conn.checkAgain();
    });
    expect(fake()._nativePorts).toHaveLength(1);
    await port()._fromHost(hostHello());
    expect(status()).toEqual({ state: 'waiting', clients: [], hostVersion: '0.2.0' });
  });

  it('still reports a missing permission, not a restart, when the permission is not granted', async () => {
    const { conn } = await setup('read', false);
    await withoutConnectNative(async () => {
      await conn.start();
    });
    expect(status().state).toBe('error');
    expect(status().message).toContain('permission');
  });

  it('cancels a pending retry when access is turned off', async () => {
    const { conn, timers } = await setup();
    await conn.start();
    await port()._hostDisconnect('Native host has exited.');
    expect(timers).toHaveLength(1);
    await conn.sync('off');
    expect(timers).toHaveLength(0);
  });

  it('answers with an error, not silence, when handling a request throws', async () => {
    await setup();
    const service = { handle: () => Promise.reject(new Error('boom')) } as unknown as AgentService;
    const conn = new AgentConnection({ service });
    await conn.sync('write');
    const r = await ask(port(), 'r1', 'library_overview');
    expect(r.error?.code).toBe('invalid');
  });

  it('follows the access setting through the service worker settings handler', async () => {
    const { conn } = await setup('off');
    setAgentConnectionForTests(conn);
    try {
      expect(agentConnection()).toBe(conn);
      await onSettingsChanged({ agentAccess: 'off' }, { agentAccess: 'read' });
      expect(conn.isOpen).toBe(true);
      await onSettingsChanged({ agentAccess: 'read' }, { agentAccess: 'off' });
      expect(conn.isOpen).toBe(false);
    } finally {
      setAgentConnectionForTests(null);
    }
  });
});
