import { describe, expect, it } from 'vitest';
import { checkHello, checkRequestSize, isToolName, jsonByteLength, MAX_REQUEST_BYTES, parseMessage, PROTOCOL, TOOL_NAMES } from '../protocol';

describe('protocol messages', () => {
  it('parses each message shape', () => {
    expect(parseMessage({ type: 'hello', protocol: 1, side: 'host', version: '0.1.0' })).toMatchObject({ type: 'hello' });
    expect(parseMessage({ type: 'auth', secret: 'abc', client: { name: 'Claude Code', version: '2' } })).toMatchObject({ type: 'auth' });
    expect(parseMessage({ type: 'client', event: 'joined', clientId: 'c1', client: { name: 'x' } })).toMatchObject({ type: 'client' });
    expect(parseMessage({ type: 'request', id: 'r1', tool: 'library_overview', params: {} })).toMatchObject({ type: 'request' });
    expect(parseMessage({ type: 'response', id: 'r1', ok: true, result: { a: 1 } })).toMatchObject({ ok: true });
    expect(parseMessage({ type: 'response', id: 'r1', ok: false, error: { code: 'conflict', message: 'x' } })).toMatchObject({ ok: false });
  });

  it('drops unknown or malformed messages', () => {
    expect(parseMessage(null)).toBeNull();
    expect(parseMessage('hello')).toBeNull();
    expect(parseMessage({ type: 'eval', code: '1+1' })).toBeNull();
    expect(parseMessage({ type: 'hello', protocol: '1', side: 'host', version: 'x' })).toBeNull();
    expect(parseMessage({ type: 'request', id: 'r1', tool: 'x', params: {}, extra: true })).toBeNull();
    expect(parseMessage({ type: 'response', id: 'r1', ok: false, error: { code: 'nope', message: 'x' } })).toBeNull();
  });

  it('knows the fixed tool table', () => {
    expect(TOOL_NAMES).toHaveLength(10);
    expect(isToolName('apply_changes')).toBe(true);
    expect(isToolName('toString')).toBe(false);
    expect(isToolName('__proto__')).toBe(false);
    expect(isToolName(42)).toBe(false);
  });
});

describe('request size', () => {
  it('measures UTF-8 bytes', () => {
    expect(jsonByteLength('é')).toBe(4);
    expect(jsonByteLength(undefined)).toBe(4);
  });

  it('accepts a request at the limit and refuses one over it as too-large', () => {
    const at = 'x'.repeat(MAX_REQUEST_BYTES - 2);
    expect(checkRequestSize(at)).toBeNull();
    const over = checkRequestSize('x'.repeat(MAX_REQUEST_BYTES));
    expect(over?.code).toBe('too-large');
    expect(over?.detail).toMatchObject({ limit: MAX_REQUEST_BYTES });
  });
});

describe('protocol version check (AC 11.2)', () => {
  it('accepts the same version', () => {
    expect(checkHello({ protocol: PROTOCOL, side: 'host' }, { side: 'extension' })).toBeNull();
  });

  it('names both versions and asks to update an older connector', () => {
    const err = checkHello({ protocol: 0, side: 'host' }, { side: 'extension', protocol: 1 });
    expect(err?.code).toBe('version-mismatch');
    expect(err?.message).toContain('protocol 1');
    expect(err?.message).toContain('protocol 0');
    expect(err?.message).toMatch(/Update the connector/);
    expect(err?.detail).toEqual({ versions: { extension: 1, host: 0 }, update: 'connector' });
  });

  it('asks to update an older extension', () => {
    const err = checkHello({ protocol: 1, side: 'extension' }, { side: 'serve', protocol: 2 });
    expect(err?.message).toMatch(/^The connector \(tabula-rasa-mcp\) uses protocol 2 but the Tabula Rasa extension uses protocol 1\. Update the Tabula Rasa extension\.$/);
    expect(err?.detail).toEqual({ versions: { serve: 2, extension: 1 }, update: 'extension' });
  });
});
