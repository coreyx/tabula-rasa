// @vitest-environment node
/** The connector's log: stderr plus a small file that starts again once it is full. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLogger, LOG_LIMIT } from '../log';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tr-log-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('createLogger', () => {
  const now = () => new Date('2026-12-04T12:00:00Z');

  it('writes timestamped lines to stderr and the log file', async () => {
    const err: string[] = [];
    const file = join(dir, 'connector.log');
    const log = createLogger({ stderr: { write: (t: string) => err.push(t) }, file, now });
    log('one');
    log('two');
    expect(err).toEqual(['2026-12-04T12:00:00.000Z one\n', '2026-12-04T12:00:00.000Z two\n']);
    expect(await readFile(file, 'utf8')).toBe(err.join(''));
  });

  it('starts the file again once it would pass the limit', async () => {
    const file = join(dir, 'connector.log');
    await writeFile(file, 'x'.repeat(LOG_LIMIT - 5));
    createLogger({ stderr: { write: () => true }, file, now })('fresh');
    expect(await readFile(file, 'utf8')).toBe('2026-12-04T12:00:00.000Z fresh\n');
  });

  it('keeps going when the file cannot be written, and works without a file', () => {
    const err: string[] = [];
    createLogger({ stderr: { write: (t: string) => err.push(t) }, file: join(dir, 'missing', 'x.log') })('still here');
    createLogger({ stderr: { write: (t: string) => err.push(t) } })('no file');
    expect(err).toHaveLength(2);
  });
});
