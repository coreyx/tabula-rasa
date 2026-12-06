/**
 * Registers every service-worker listener. MV3 requires listeners to be added synchronously at the top level,
 * so registerAll() adds them all before any await and kicks off async setup afterwards.
 */
import { normalizeSettings, SETTINGS_KEY, type Settings } from '../core/settings';
import {
  onActionClicked,
  onCommand,
  onMessage,
  onNotificationClicked,
  onOmniboxInputChanged,
  onOmniboxInputEntered,
  syncActionPopup,
} from './actions';
import { agentConnection } from './agent/connection';
import {
  changedLibrary,
  initRunState,
  onBackupAlarm,
  onLibraryChanged,
  onWindowCreated,
  onWindowRemoved,
  rebuildBookmarkMirror,
  syncBackupAlarms,
  updateSyncSafetyNet,
} from './backups';
import { HISTORY_PURGE_ALARM, onTabCreated, onTabRemoved, onTabUpdated, primeTabCache, runHistoryPurge } from './history';
import { onInstalled, onStartup } from './install';
import { onMenuClicked, rebuildMenus } from './menus';

const logErr = (where: string) => (e: unknown) => console.error(`Tabula Rasa (${where}):`, e);
/** Wraps an async handler so a rejection is logged and the listener itself returns nothing. */
const safe =
  <A extends unknown[]>(where: string, fn: (...a: A) => Promise<unknown>) =>
  (...a: A): void => {
    fn(...a).catch(logErr(where));
  };

export async function onSettingsChanged(oldRaw: unknown, newRaw: unknown): Promise<void> {
  const prev: Settings = normalizeSettings(oldRaw);
  const next: Settings = normalizeSettings(newRaw);
  const tasks: Promise<unknown>[] = [];
  if (prev.showContextMenus !== next.showContextMenus) tasks.push(rebuildMenus(next));
  if (prev.toolbarAction !== next.toolbarAction) tasks.push(syncActionPopup(next));
  if (prev.fileBackups !== next.fileBackups || prev.crashProtection !== next.crashProtection) tasks.push(syncBackupAlarms(next));
  if (!prev.syncSafetyNet && next.syncSafetyNet) tasks.push(updateSyncSafetyNet());
  if (!prev.bookmarkMirror && next.bookmarkMirror) tasks.push(rebuildBookmarkMirror());
  // Off closes the connector link and refuses requests not yet started; turning access on opens it (REQ-1.0.6).
  if (prev.agentAccess !== next.agentAccess) tasks.push(agentConnection().sync(next.agentAccess));
  await Promise.allSettled(tasks);
}

export async function onStorageChanged(changes: Record<string, chrome.storage.StorageChange>, area: string): Promise<void> {
  if (area !== 'local') return;
  const tasks: Promise<unknown>[] = [];
  if (changes[SETTINGS_KEY]) tasks.push(onSettingsChanged(changes[SETTINGS_KEY].oldValue, changes[SETTINGS_KEY].newValue));
  if (changedLibrary(changes)) tasks.push(onLibraryChanged());
  await Promise.all(tasks);
}

export async function onAlarm(alarm: { name: string }): Promise<void> {
  if (alarm.name === HISTORY_PURGE_ALARM) {
    await runHistoryPurge();
    return;
  }
  await onBackupAlarm(alarm.name);
}

export function registerAll(): void {
  chrome.runtime.onInstalled.addListener(safe('install', onInstalled));
  chrome.runtime.onStartup.addListener(safe('startup', onStartup));
  chrome.runtime.onMessage.addListener(onMessage);
  chrome.action.onClicked.addListener(safe('action', onActionClicked));
  chrome.commands.onCommand.addListener(safe('command', onCommand));
  chrome.contextMenus.onClicked.addListener(safe('menu', onMenuClicked));
  chrome.omnibox.onInputChanged.addListener(safe('omnibox', onOmniboxInputChanged));
  chrome.omnibox.onInputEntered.addListener(safe('omnibox', (text: string, disposition: string) => onOmniboxInputEntered(text, disposition)));
  chrome.notifications.onClicked.addListener(safe('notification', onNotificationClicked));
  chrome.notifications.onButtonClicked.addListener(safe('notification', (id: string, buttonIndex: number) => onNotificationClicked(id, buttonIndex)));
  chrome.tabs.onCreated.addListener(safe('tabs', onTabCreated));
  chrome.tabs.onUpdated.addListener(safe('tabs', onTabUpdated));
  chrome.tabs.onRemoved.addListener(safe('tabs', (id: number, info: unknown) => onTabRemoved(id, info)));
  chrome.windows.onCreated.addListener(safe('windows', () => onWindowCreated()));
  chrome.windows.onRemoved.addListener(safe('windows', () => onWindowRemoved()));
  chrome.alarms.onAlarm.addListener(safe('alarm', onAlarm));
  chrome.storage.onChanged.addListener(safe('storage', onStorageChanged));

  try {
    chrome.omnibox.setDefaultSuggestion({ description: 'Search saved tabs in Tabula Rasa' });
  } catch {
    /* ignore */
  }
  void initRunState().catch(logErr('init'));
  void primeTabCache().catch(logErr('init'));
  // With access on, every service-worker start reopens the link; the open port then keeps the worker alive.
  void agentConnection().start().catch(logErr('agent'));
}
