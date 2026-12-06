import { basename, join } from 'node:path';

/**
 * Where a test's host or scripted host listens. On Linux and macOS that is a socket file in `dir`, in a folder the host
 * creates. Windows cannot listen on a file path, so there it is a named pipe, with no folder, as the connector's own
 * `paths.ts` does. The pipe name comes from `dir`'s unique name, so two calls with the same `dir` and `name` give the
 * same pipe (tests that start a second host on the address of the first rely on that) and different tests never meet.
 */
export function testEndpoint(dir: string, name = 'tabula-rasa-mcp'): { socketDir: string | null; socketPath: string } {
  if (process.platform === 'win32') {
    return { socketDir: null, socketPath: `\\\\.\\pipe\\${name}-${basename(dir)}` };
  }
  const socketDir = join(dir, 'sock');
  return { socketDir, socketPath: join(socketDir, `${name}.sock`) };
}

/**
 * Like `testEndpoint`, for a test that listens itself and so has no folder for the host to create: a socket file
 * directly in `dir` on Linux and macOS, and the same kind of named pipe as `testEndpoint` on Windows.
 */
export function flatEndpoint(dir: string, name: string): string {
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}-${basename(dir)}` : join(dir, `${name}.sock`);
}
