// @vitest-environment node
/** Where the connector keeps its files on each OS (tech decisions: install folders, pipe or socket, manifest). */
import { describe, expect, it } from 'vitest';
import { connectorPaths, currentPlatform, userHash } from '../paths';

describe('connectorPaths', () => {
  it('uses local app data, a per-user named pipe and the registry on Windows', () => {
    const p = connectorPaths({
      platform: 'win32',
      home: 'C:\\Users\\Ana',
      username: 'Ana',
      env: { LOCALAPPDATA: 'C:\\Users\\Ana\\AppData\\Local' },
    });
    expect(p.installDir).toBe('C:\\Users\\Ana\\AppData\\Local\\TabulaRasa\\mcp');
    expect(p.socketDir).toBeNull();
    expect(p.socketPath).toBe(`\\\\.\\pipe\\tabula-rasa-mcp-${userHash('Ana')}`);
    expect(p.secretFile).toBe('C:\\Users\\Ana\\AppData\\Local\\TabulaRasa\\mcp\\secret');
    expect(p.manifestFile).toBe('C:\\Users\\Ana\\AppData\\Local\\TabulaRasa\\mcp\\tabula_rasa.mcp.json');
    expect(p.registryKey).toBe('HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\tabula_rasa.mcp');
    // Without LOCALAPPDATA it falls back to the usual place under the home folder.
    expect(connectorPaths({ platform: 'win32', home: 'C:\\Users\\Ana', username: 'Ana', env: {} }).installDir).toBe(
      'C:\\Users\\Ana\\AppData\\Local\\TabulaRasa\\mcp',
    );
  });

  it("uses Application Support and Chrome's own manifest folder on macOS", () => {
    const p = connectorPaths({ platform: 'darwin', home: '/Users/ana', username: 'ana', env: {} });
    expect(p.installDir).toBe('/Users/ana/Library/Application Support/TabulaRasa/mcp');
    expect(p.socketDir).toBe(p.installDir);
    expect(p.socketPath).toBe('/Users/ana/Library/Application Support/TabulaRasa/mcp/tabula-rasa-mcp.sock');
    expect(p.manifestFile).toBe(
      '/Users/ana/Library/Application Support/Google/Chrome/NativeMessagingHosts/tabula_rasa.mcp.json',
    );
    expect(p.registryKey).toBeNull();
    // A Unix socket path must stay short (104 bytes on macOS).
    expect(Buffer.byteLength(p.socketPath)).toBeLessThan(104);
  });

  it('follows the XDG folders on Linux, with the socket in the runtime folder when there is one', () => {
    const p = connectorPaths({
      platform: 'linux',
      home: '/home/ana',
      username: 'ana',
      env: { XDG_RUNTIME_DIR: '/run/user/1000' },
    });
    expect(p.installDir).toBe('/home/ana/.local/share/tabula-rasa/mcp');
    expect(p.socketDir).toBe('/run/user/1000/tabula-rasa');
    expect(p.socketPath).toBe('/run/user/1000/tabula-rasa/tabula-rasa-mcp.sock');
    expect(p.secretFile).toBe('/home/ana/.local/share/tabula-rasa/mcp/secret');
    expect(p.logFile).toBe('/home/ana/.local/share/tabula-rasa/mcp/connector.log');
    expect(p.manifestFile).toBe('/home/ana/.config/google-chrome/NativeMessagingHosts/tabula_rasa.mcp.json');

    const custom = connectorPaths({
      platform: 'linux',
      home: '/home/ana',
      username: 'ana',
      env: { XDG_DATA_HOME: '/data', XDG_CONFIG_HOME: '/cfg' },
    });
    expect(custom.installDir).toBe('/data/tabula-rasa/mcp');
    expect(custom.socketDir).toBe('/data/tabula-rasa/mcp');
    expect(custom.manifestFile).toBe('/cfg/google-chrome/NativeMessagingHosts/tabula_rasa.mcp.json');
  });

  it('gives each Windows user a different pipe, whatever the case of the login name', () => {
    expect(userHash('Ana')).toBe(userHash('ana'));
    expect(userHash('ana')).not.toBe(userHash('bo'));
    expect(userHash('ana')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('describes the machine it runs on', () => {
    const p = currentPlatform();
    expect(p.platform).toBe(process.platform);
    expect(p.username).toBeTruthy();
    expect(connectorPaths().installDir).toContain(
      p.platform === 'win32' ? 'TabulaRasa' : p.platform === 'darwin' ? 'TabulaRasa' : 'tabula-rasa',
    );
  });
});
