/**
 * Where the connector keeps its files on each OS: the install folder, the local pipe or socket that joins the
 * MCP server to the native messaging host, the secret file, and the place Chrome looks for the host's manifest.
 * Everything is worked out from a {@link Platform} description so it can be tested for every OS on any OS.
 */
import { createHash } from 'node:crypto';
import { homedir, userInfo } from 'node:os';
import { posix, win32 } from 'node:path';
import { NATIVE_HOST_NAME } from '../../src/agent/protocol';

/** The facts about the machine that the paths depend on. */
export interface Platform {
  platform: NodeJS.Platform;
  /** The user's home folder. */
  home: string;
  /** The user's login name; only Windows uses it, to give each user their own pipe. */
  username: string;
  env: Record<string, string | undefined>;
}

/** Every path the connector uses on one machine. */
export interface ConnectorPaths {
  /** Holds the bundle, the launcher, the secret, the log and (on Windows) the manifest. */
  installDir: string;
  /** The folder the socket lives in, created with mode 0700; null on Windows, where a named pipe has no folder. */
  socketDir: string | null;
  /** What `net` listens on and connects to: a Unix socket file or a Windows named pipe. */
  socketPath: string;
  /** The install secret every MCP server must present before the host relays anything (REQ-9.0.3). */
  secretFile: string;
  /** The size-capped log, since stdout is reserved for protocol data. */
  logFile: string;
  /** Where the native messaging manifest is written. */
  manifestFile: string;
  /** Windows only: the registry key whose default value points Chrome at the manifest. */
  registryKey: string | null;
}

const SOCKET_NAME = 'tabula-rasa-mcp.sock';
const PIPE_PREFIX = 'tabula-rasa-mcp-';

/** The real machine this process runs on. */
export function currentPlatform(): Platform {
  return { platform: process.platform, home: homedir(), username: safeUsername(), env: process.env };
}

/** Works out every path for a platform, following the layout in the spec's tech decisions. */
export function connectorPaths(p: Platform = currentPlatform()): ConnectorPaths {
  const manifestName = `${NATIVE_HOST_NAME}.json`;
  if (p.platform === 'win32') {
    const local = p.env.LOCALAPPDATA || win32.join(p.home, 'AppData', 'Local');
    const installDir = win32.join(local, 'TabulaRasa', 'mcp');
    return {
      installDir,
      socketDir: null,
      socketPath: `\\\\.\\pipe\\${PIPE_PREFIX}${userHash(p.username)}`,
      secretFile: win32.join(installDir, 'secret'),
      logFile: win32.join(installDir, 'connector.log'),
      manifestFile: win32.join(installDir, manifestName),
      registryKey: `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${NATIVE_HOST_NAME}`,
    };
  }
  const mac = p.platform === 'darwin';
  const installDir = mac
    ? posix.join(p.home, 'Library', 'Application Support', 'TabulaRasa', 'mcp')
    : posix.join(p.env.XDG_DATA_HOME || posix.join(p.home, '.local', 'share'), 'tabula-rasa', 'mcp');
  // XDG_RUNTIME_DIR is the user's own 0700 folder for sockets; a subfolder keeps ours separate and lets the
  // connector set its mode itself. Without it, the install folder (also 0700) holds the socket.
  const socketDir = p.env.XDG_RUNTIME_DIR ? posix.join(p.env.XDG_RUNTIME_DIR, 'tabula-rasa') : installDir;
  const chromeDir = mac
    ? posix.join(p.home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts')
    : posix.join(p.env.XDG_CONFIG_HOME || posix.join(p.home, '.config'), 'google-chrome', 'NativeMessagingHosts');
  return {
    installDir,
    socketDir,
    socketPath: posix.join(socketDir, SOCKET_NAME),
    secretFile: posix.join(installDir, 'secret'),
    logFile: posix.join(installDir, 'connector.log'),
    manifestFile: posix.join(chromeDir, manifestName),
    registryKey: null,
  };
}

/**
 * A short, stable hash of the login name for the pipe's name. Named pipes are visible machine-wide on Windows, so
 * each user needs their own name; hashing keeps the name free of characters a pipe name can't hold.
 */
export function userHash(username: string): string {
  return createHash('sha256').update(username.toLowerCase()).digest('hex').slice(0, 16);
}

/** The login name, or a fixed stand-in where the OS can't say (some containers have no passwd entry). */
function safeUsername(): string {
  try {
    return userInfo().username;
  } catch {
    return process.env.USERNAME || process.env.USER || 'user';
  }
}
