// @vitest-environment node
/** Native messaging framing and the pipe's JSON lines: round trips, split reads and limits. */
import { describe, expect, it } from 'vitest';
import { encodeLine, encodeNative, LineDecoder, MAX_TO_CHROME, NativeDecoder } from '../framing';

describe('native framing', () => {
  it('round-trips messages, including several in one chunk', () => {
    const a = { type: 'hello', text: 'Grüße 👋' };
    const b = { n: [1, 2, 3] };
    const d = new NativeDecoder();
    expect(d.push(Buffer.concat([encodeNative(a), encodeNative(b)]))).toEqual([a, b]);
  });

  it('puts the length first, in the machine byte order', () => {
    const frame = encodeNative({ a: 1 });
    const body = Buffer.from('{"a":1}');
    const len = process.arch === 's390x' ? frame.readUInt32BE(0) : frame.readUInt32LE(0);
    expect(len).toBe(body.length);
    expect(frame.subarray(4)).toEqual(body);
  });

  it('reassembles a message delivered one byte at a time', () => {
    const msg = { type: 'request', id: '1', params: { title: 'x'.repeat(300) } };
    const frame = encodeNative(msg);
    const d = new NativeDecoder();
    const out: unknown[] = [];
    for (let i = 0; i < frame.length; i++) out.push(...d.push(frame.subarray(i, i + 1)));
    expect(out).toEqual([msg]);
  });

  it("refuses to frame a message over Chrome's 1 MB limit", () => {
    expect(() => encodeNative({ s: 'x'.repeat(MAX_TO_CHROME) })).toThrow(RangeError);
    expect(encodeNative({ s: 'x' }, 20).length).toBeGreaterThan(4);
  });

  it('throws on a length over the limit and on a body that is not JSON', () => {
    expect(() => new NativeDecoder(10).push(Buffer.concat([head(1000), Buffer.alloc(8)]))).toThrow(RangeError);
    expect(() => new NativeDecoder().push(Buffer.concat([head(4), Buffer.from('nope')]))).toThrow(SyntaxError);
  });
});

/** A length prefix in the same byte order the encoder uses. */
function head(n: number): Buffer {
  const b = Buffer.alloc(4);
  if (encodeNative(1).readUInt32LE(0) === 1) b.writeUInt32LE(n);
  else b.writeUInt32BE(n);
  return b;
}

describe('JSON lines', () => {
  it('round-trips messages split across chunks and splits a chunk holding several', () => {
    const d = new LineDecoder();
    const line = encodeLine({ a: 'é' }) + encodeLine({ b: 2 });
    const bytes = Buffer.from(line);
    // Split inside the two-byte "é" to show multi-byte characters survive a split read.
    const cut = bytes.indexOf(0xc3) + 1;
    expect(d.push(bytes.subarray(0, cut))).toEqual([]);
    expect(d.push(bytes.subarray(cut))).toEqual([{ a: 'é' }, { b: 2 }]);
  });

  it('skips blank lines, reports junk as undefined and accepts strings', () => {
    const d = new LineDecoder();
    expect(d.push('\n  \nnot json\n{"ok":true}\n')).toEqual([undefined, { ok: true }]);
  });

  it('throws when a line grows past the limit without ending', () => {
    const d = new LineDecoder(8);
    expect(() => d.push('{"aaaaaaaaaaaa')).toThrow(RangeError);
  });
});
