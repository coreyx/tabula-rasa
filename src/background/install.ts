/** Install, update and browser start (REQ-23). Never saves or closes tabs. */
import { loadSettings } from '../core/settings';
import { pruneSnapshots, takeSnapshot } from '../core/snapshots';
import { syncActionPopup } from './actions';
import { checkCrashOnStartup, syncBackupAlarms } from './backups';
import { openDashboard, WELCOME_PAGE, WHATS_NEW_ROUTE } from './common';
import { ensureHistoryAlarm, primeTabCache } from './history';
import { rebuildMenus } from './menus';

/** Menus, toolbar popup and alarms to match the current settings. */
export async function setupFromSettings(): Promise<void> {
  const s = await loadSettings();
  await Promise.allSettled([rebuildMenus(s), syncActionPopup(s), syncBackupAlarms(s), ensureHistoryAlarm()]);
}

export async function onInstalled(details: { reason: string; previousVersion?: string }): Promise<void> {
  await setupFromSettings();
  void primeTabCache().catch(() => undefined);
  if (details.reason === 'install') {
    await chrome.tabs.create({ url: chrome.runtime.getURL(WELCOME_PAGE) });
  } else if (details.reason === 'update') {
    const s = await loadSettings();
    try {
      await takeSnapshot('update', { force: true });
      await pruneSnapshots(s.snapshotLimit);
    } catch (e) {
      console.warn('Tabula Rasa: update snapshot failed', e);
    }
    if (s.showWhatsNew) await openDashboard(WHATS_NEW_ROUTE);
  }
}

export async function onStartup(): Promise<void> {
  await setupFromSettings();
  try {
    await checkCrashOnStartup();
  } catch (e) {
    console.warn('Tabula Rasa: crash check failed', e);
  }
  const s = await loadSettings();
  if (s.openDashboardOnStartup) await openDashboard();
}
