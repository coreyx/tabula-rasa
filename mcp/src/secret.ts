/**
 * The per-install secret (REQ-9.0.3): 32 random bytes as hex, in a file only the current user can read. Every MCP
 * server process sends it before the host relays anything, which is what keeps other users out on Windows, where
 * Node can't restrict a named pipe; on macOS and Linux the socket folder's mode already does.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';

/** Length of the secret in bytes before hex encoding. */
export const SECRET_BYTES = 32;

/** Writes a new secret to `file` with mode 0600 and returns it. Replaces any old secret. */
export async function writeSecret(file: string): Promise<string> {
  const secret = randomBytes(SECRET_BYTES).toString('hex');
  await writeFile(file, secret + '\n', { mode: 0o600 });
  // The mode passed to writeFile only applies to a new file, and the umask can narrow it further; set it
  // explicitly so an existing file with looser permissions is tightened too.
  await chmod(file, 0o600);
  return secret;
}

/** Reads the secret from `file`. Throws when the file is missing or doesn't hold a secret. */
export async function readSecret(file: string): Promise<string> {
  const secret = (await readFile(file, 'utf8')).trim();
  if (!/^[0-9a-f]{64}$/.test(secret))
    throw new Error(`${file} does not hold a connector secret. Run the installer again.`);
  return secret;
}

/** Compares a presented secret with the real one in constant time, so timing reveals nothing about it. */
export function secretMatches(presented: unknown, secret: string): boolean {
  if (typeof presented !== 'string') return false;
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
