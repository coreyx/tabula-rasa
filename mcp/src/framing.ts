/**
 * Message framing for the connector's two links. Chrome's native messaging puts a 4-byte length, in the machine's
 * byte order, before each UTF-8 JSON message; the local pipe between the MCP server and the host carries one JSON
 * message per line. Both decoders take chunks as they arrive and cope with a message split across reads or several
 * messages in one read.
 */
import { endianness } from 'node:os';

/** Largest message the host may send to Chrome; Chrome closes the port on anything bigger. */
export const MAX_TO_CHROME = 1024 * 1024;
/** Largest message Chrome sends to a host. */
export const MAX_FROM_CHROME = 64 * 1024 * 1024;
/** Longest line accepted on the pipe: a request is at most 512 KB, and a reply is paged well below this. */
export const MAX_LINE = 64 * 1024 * 1024;

const LITTLE = endianness() === 'LE';

/** Frames one message for Chrome. Throws when it is over Chrome's limit, so the caller can answer with an error instead. */
export function encodeNative(message: unknown, limit = MAX_TO_CHROME): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > limit) throw new RangeError(`Message is ${body.length} bytes; the limit is ${limit}.`);
  const head = Buffer.alloc(4);
  if (LITTLE) head.writeUInt32LE(body.length, 0);
  else head.writeUInt32BE(body.length, 0);
  return Buffer.concat([head, body]);
}

/**
 * Reads native messages from Chrome. Each call to {@link push} returns the messages completed by that chunk.
 * A length over the limit or a body that isn't JSON means the stream can't be trusted any more, so it throws.
 */
export class NativeDecoder {
  private buf: Buffer = Buffer.alloc(0);

  constructor(private readonly limit = MAX_FROM_CHROME) {}

  push(chunk: Buffer): unknown[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: unknown[] = [];
    while (this.buf.length >= 4) {
      const size = LITTLE ? this.buf.readUInt32LE(0) : this.buf.readUInt32BE(0);
      if (size > this.limit)
        throw new RangeError(`Native message of ${size} bytes is over the ${this.limit}-byte limit.`);
      if (this.buf.length < 4 + size) break;
      const body = this.buf.subarray(4, 4 + size).toString('utf8');
      this.buf = this.buf.subarray(4 + size);
      out.push(JSON.parse(body));
    }
    return out;
  }
}

/** One message as a line for the pipe. JSON never contains a raw newline, so the line break ends the message. */
export function encodeLine(message: unknown): string {
  return JSON.stringify(message) + '\n';
}

/**
 * Reads JSON lines from the pipe. Lines that aren't JSON come back as `undefined`, so the reader can decide
 * whether to drop them or to close the connection; a line longer than the limit throws.
 */
export class LineDecoder {
  private pending = '';
  private readonly decoder = new TextDecoder();

  constructor(private readonly limit = MAX_LINE) {}

  push(chunk: Buffer | string): unknown[] {
    this.pending += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    const out: unknown[] = [];
    let nl: number;
    while ((nl = this.pending.indexOf('\n')) !== -1) {
      const line = this.pending.slice(0, nl).trim();
      this.pending = this.pending.slice(nl + 1);
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        out.push(undefined);
      }
    }
    if (this.pending.length > this.limit)
      throw new RangeError(`A line on the pipe is over the ${this.limit}-character limit.`);
    return out;
  }
}
