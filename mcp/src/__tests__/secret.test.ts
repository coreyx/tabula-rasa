// @vitest-environment node
/** The per-install secret: random, private to the user, checked in constant time (REQ-9.0.3, AC 9.4). */
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSecret, secretMatches, writeSecret } from '../secret';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tr-secret-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('secret', () => {
  it('writes 32 random bytes as hex and reads them back', async () => {
    const file = join(dir, 'secret');
    const s = await writeSecret(file);
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(await readSecret(file)).toBe(s);
    expect(await writeSecret(file)).not.toBe(s);
  });

  it.runIf(process.platform !== 'win32')(
    'makes the file readable by the current user only, even if it existed with looser permissions (AC 9.4)',
    async () => {
      const file = join(dir, 'secret');
      await writeFile(file, 'old', { mode: 0o644 });
      await writeSecret(file);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    },
  );

  it('refuses a file that does not hold a secret', async () => {
    const file = join(dir, 'secret');
    await writeFile(file, 'hello');
    await expect(readSecret(file)).rejects.toThrow(/does not hold a connector secret/);
  });

  it('matches only the exact secret', () => {
    const s = 'ab'.repeat(32);
    expect(secretMatches(s, s)).toBe(true);
    expect(secretMatches('ab'.repeat(31) + 'ac', s)).toBe(false);
    expect(secretMatches('ab', s)).toBe(false);
    expect(secretMatches(undefined, s)).toBe(false);
    expect(secretMatches(42, s)).toBe(false);
  });
});
