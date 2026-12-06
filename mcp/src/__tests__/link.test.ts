// @vitest-environment node
/** The MCP server's link to the host, against scripted hosts: protocol checks, refusals and late answers. */
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROTOCOL } from '../../../src/agent/protocol';
import { encodeLine, LineDecoder } from '../framing';
import { HostLink } from '../link';
import { testEndpoint } from './endpoint';

let dir: string;
let server: Server | null;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tr-link-'));
  server = null;
});
afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  await rm(dir, { recursive: true, force: true });
});

/** A scripted host: `onLine` is called with each message the link sends and the socket to answer on. */
async function scriptedHost(onLine: (msg: Record<string, unknown>, socket: Socket) => void): Promise<string> {
  const path = testEndpoint(dir, 'h').socketPath;
  server = createServer((socket) => {
    const lines = new LineDecoder();
    socket.on('data', (c: Buffer) => {
      for (const m of lines.push(c)) onLine(m as Record<string, unknown>, socket);
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((r) => server!.listen(path, () => r()));
  return path;
}

const link = (socketPath: string, timeoutMs = 1000) =>
  new HostLink({
    socketPath,
    readSecret: async () => 'secret',
    version: '1.0.0',
    client: () => ({ name: 'Agent' }),
    timeoutMs,
  });

describe('HostLink', () => {
  it('sends hello then the secret with the agent name, and relays requests', async () => {
    const seen: Record<string, unknown>[] = [];
    const path = await scriptedHost((m, s) => {
      seen.push(m);
      if (m.type === 'auth') s.write(encodeLine({ type: 'hello', protocol: PROTOCOL, side: 'host', version: '1' }));
      if (m.type === 'request') s.write(encodeLine({ type: 'response', id: m.id, ok: true, result: { changes: [] } }));
    });
    const l = link(path);
    expect(l.connected).toBe(false);
    // Two calls at once share one connection attempt.
    const [a, b] = await Promise.all([l.call('list_changes', {}), l.call('list_changes', {})]);
    expect(a).toEqual({ ok: true, result: { changes: [] } });
    expect(b.ok).toBe(true);
    expect(l.connected).toBe(true);
    expect(seen.slice(0, 2)).toEqual([
      { type: 'hello', protocol: PROTOCOL, side: 'serve', version: '1.0.0' },
      { type: 'auth', secret: 'secret', client: { name: 'Agent' } },
    ]);
    expect(seen.filter((m) => m.type === 'request')).toHaveLength(2);
    l.close();
    expect(l.connected).toBe(false);
  });

  it('reports a host on another protocol as a mismatch naming both versions (AC 11.2)', async () => {
    const path = await scriptedHost((m, s) => {
      if (m.type === 'auth') s.write(encodeLine({ type: 'hello', protocol: PROTOCOL + 1, side: 'host', version: '9' }));
    });
    const r = await link(path).call('list_changes', {});
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'version-mismatch', detail: { versions: { serve: PROTOCOL, host: PROTOCOL + 1 } } },
    });
  });

  it("passes on the host's own refusal, such as a mismatch it found", async () => {
    const path = await scriptedHost((m, s) => {
      if (m.type === 'auth')
        s.end(
          encodeLine({
            type: 'response',
            id: 'host',
            ok: false,
            error: { code: 'version-mismatch', message: 'Update the connector.' },
          }),
        );
    });
    expect(await link(path).call('list_changes', {})).toEqual({
      ok: false,
      error: { code: 'version-mismatch', message: 'Update the connector.' },
    });
  });

  it('treats a host that closes without a word, as it does for a wrong secret, as not connected', async () => {
    const path = await scriptedHost((m, s) => {
      if (m.type === 'auth') s.destroy();
    });
    expect(await link(path).call('list_changes', {})).toMatchObject({ ok: false, error: { code: 'not-connected' } });
  });

  it('ignores junk and answers for calls it is not waiting for, and notices the host leaving', async () => {
    const path = await scriptedHost((m, s) => {
      if (m.type === 'auth') {
        s.write('junk\n');
        s.write(encodeLine({ type: 'response', id: 'host', ok: true, result: 1 }));
        s.write(encodeLine({ type: 'hello', protocol: PROTOCOL, side: 'host', version: '1' }));
      }
      if (m.type === 'request') {
        s.write(encodeLine({ type: 'response', id: 'nobody', ok: true, result: 1 }));
        s.write(encodeLine({ type: 'hello', protocol: PROTOCOL, side: 'host', version: '1' }));
        s.write(encodeLine({ type: 'response', id: m.id, ok: false, error: { code: 'locked', message: 'Locked.' } }));
        // end() flushes the replies before closing; destroy() can drop them on a Windows pipe.
        s.end();
      }
    });
    const l = link(path);
    expect(await l.call('list_changes', {})).toEqual({ ok: false, error: { code: 'locked', message: 'Locked.' } });
    for (let i = 0; i < 200 && l.connected; i++) await new Promise((r) => setTimeout(r, 10));
    expect(l.connected).toBe(false);
  });
});
