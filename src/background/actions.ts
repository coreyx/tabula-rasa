/** Toolbar button, keyboard commands, omnibox and page messages (REQ-1.0.1, 1.0.10, 10.4, 17). */
import { loadSettings, type Settings } from '../core/settings';
import type { SavedTab } from '../core/model';
import { fileAccessAllowed, isFileUrl, isRestorable } from '../core/restore';
import { INCOGNITO_NOTIFICATION_PREFIX, loadedStore, openDashboard, POPUP_PAGE, SAVED_NOTIFICATION_PREFIX } from './common';
import { openSidePanel } from './menus';
import {
  confirmIncognitoSave,
  dismissIncognitoSave,
  handleSaveMessage,
  isSaveMessage,
  pendingIncognitoSaves,
  saveByMode,
} from './save';
import { agentConnection } from './agent/connection';

/** Keeps the toolbar popup in sync with the toolbarAction setting. */
export async function syncActionPopup(settings?: Settings): Promise<void> {
  const s = settings ?? (await loadSettings());
  try {
    await chrome.action.setPopup({ popup: s.toolbarAction === 'popup' ? POPUP_PAGE : '' });
  } catch (e) {
    console.warn('Tabula Rasa: setPopup failed', e);
  }
}

/** Fires only when no popup is set. */
export async function onActionClicked(tab?: chrome.tabs.Tab): Promise<void> {
  const s = await loadSettings();
  if (s.toolbarAction === 'save') {
    await saveByMode('all', { tab, settings: s });
  } else if (s.toolbarAction === 'dashboard') {
    await openDashboard();
  } else {
    // Popup mode but the popup was not set (e.g. right after a settings change): set it and fall back.
    await syncActionPopup(s);
    const openPopup = (chrome.action as unknown as { openPopup?: () => Promise<void> }).openPopup;
    try {
      if (!openPopup) throw new Error('openPopup unavailable');
      await openPopup.call(chrome.action);
    } catch {
      await openDashboard();
    }
  }
}

export async function onCommand(command: string, tab?: chrome.tabs.Tab): Promise<void> {
  switch (command) {
    case 'open-side-panel':
      return openSidePanel(tab);
    case 'save-all':
      await saveByMode('all', { tab });
      return;
    case 'save-current-tab':
      await saveByMode('tab', { tab });
      return;
    case 'open-dashboard':
      await openDashboard();
      return;
  }
}

// ---------------- Omnibox ----------------

export function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

export const OMNIBOX_MAX = 8;

export function searchSavedTabs(groups: Iterable<{ tabs: SavedTab[] }>, text: string, max = OMNIBOX_MAX): SavedTab[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const out: SavedTab[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    for (const t of g.tabs) {
      if (seen.has(t.url)) continue;
      if (t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)) {
        seen.add(t.url);
        out.push(t);
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}

export async function omniboxSuggestions(text: string): Promise<chrome.omnibox.SuggestResult[]> {
  const store = await loadedStore();
  const groups = Object.values(store.getState().groups).sort((a, b) => b.createdAt - a.createdAt);
  return searchSavedTabs(groups, text).map((t) => ({
    content: t.url,
    description: `${escapeXml(t.title || t.url)} - <url>${escapeXml(t.url)}</url>`,
  }));
}

export async function onOmniboxInputChanged(text: string, suggest: (s: chrome.omnibox.SuggestResult[]) => void): Promise<void> {
  try {
    suggest(await omniboxSuggestions(text));
  } catch (e) {
    console.warn('Tabula Rasa: omnibox', e);
    suggest([]);
  }
}

export async function onOmniboxInputEntered(text: string, disposition: string = 'currentTab'): Promise<void> {
  const store = await loadedStore();
  const url = text.trim();
  const match = Object.values(store.getState().groups).some((g) => g.tabs.some((t) => t.url === url));
  if (
    match &&
    isRestorable(url) &&
    (!isFileUrl(url) || (await fileAccessAllowed())) &&
    (await openOmniboxUrl(url, disposition))
  )
    return;
  await openDashboard(`#/saved?q=${encodeURIComponent(url)}`);
}

/**
 * Opens a saved URL picked in the omnibox, in the current tab or a new one as Chrome asked. Returns false when Chrome
 * refuses it, so the caller can fall back to the dashboard's search instead of failing without a word.
 */
async function openOmniboxUrl(url: string, disposition: string): Promise<boolean> {
  try {
    if (disposition === 'currentTab') {
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active?.id !== undefined) {
        await chrome.tabs.update(active.id, { url });
        return true;
      }
    }
    await chrome.tabs.create({ url, active: disposition !== 'newBackgroundTab' });
    return true;
  } catch (e) {
    console.warn('Tabula Rasa: could not open', url, e);
    return false;
  }
}

// ---------------- Messages and notifications ----------------

/** runtime.onMessage listener. Returns true when it will answer asynchronously. */
export function onMessage(msg: unknown, _sender: unknown, sendResponse: (r: unknown) => void): boolean {
  if (isSaveMessage(msg)) {
    void handleSaveMessage(msg).then(sendResponse);
    return true;
  }
  if (msg && typeof msg === 'object' && (msg as { type?: string }).type === 'openDashboard') {
    const route = (msg as { route?: string }).route;
    void openDashboard(route).then(
      () => sendResponse({ ok: true }),
      (e) => sendResponse({ ok: false, error: String(e) }),
    );
    return true;
  }
  // The incognito question shown in the popup and dashboard banner: list what is waiting, then answer one. The pages
  // go through here because only the service worker owns the held-back tabs and the toolbar badge.
  const type = msg && typeof msg === 'object' ? (msg as { type?: string }).type : undefined;
  if (type === 'incognitoPending') {
    void pendingIncognitoSaves().then(
      (pending) => sendResponse({ ok: true, pending }),
      (e) => sendResponse({ ok: false, error: String(e) }),
    );
    return true;
  }
  if (type === 'incognitoConfirm' || type === 'incognitoDismiss') {
    const id = (msg as { id?: unknown }).id;
    if (typeof id !== 'string') {
      sendResponse({ ok: false, error: 'missing id' });
      return false;
    }
    const answer = type === 'incognitoConfirm' ? confirmIncognitoSave(id).then(() => undefined) : dismissIncognitoSave(id);
    void answer.then(
      () => sendResponse({ ok: true }),
      (e) => sendResponse({ ok: false, error: String(e) }),
    );
    return true;
  }
  // "Check again" in the Agent access settings: retry the connector link after the user has installed or fixed it.
  if (msg && typeof msg === 'object' && (msg as { type?: string }).type === 'agentCheckAgain') {
    void agentConnection()
      .checkAgain()
      .then(
        () => sendResponse({ ok: true }),
        (e) => sendResponse({ ok: false, error: String(e) }),
      );
    return true;
  }
  return false;
}

/**
 * A click on a notification or one of its buttons. For the incognito question, button 0 is "Save them", button 1 is
 * "Leave open", and a click on the notification itself also leaves the tabs open: only an explicit "Save them" may
 * write incognito tabs to the library.
 */
export async function onNotificationClicked(id: string, buttonIndex?: number): Promise<void> {
  if (id.startsWith(INCOGNITO_NOTIFICATION_PREFIX)) {
    if (buttonIndex === 0) await confirmIncognitoSave(id);
    else await dismissIncognitoSave(id);
    return;
  }
  if (!id.startsWith(SAVED_NOTIFICATION_PREFIX)) return;
  await openDashboard();
  try {
    await chrome.notifications.clear(id);
  } catch {
    /* ignore */
  }
}
