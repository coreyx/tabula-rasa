/** Helpers shared by the service-worker modules. No side effects at import time. */
import { getStore, type Store } from '../core/store';

const loading = new WeakMap<Store, Promise<Store>>();

/** The context's Store, loaded once. */
export function loadedStore(): Promise<Store> {
  const s = getStore();
  if (s.isLoaded) return Promise.resolve(s);
  let p = loading.get(s);
  if (!p) {
    p = s.load().then(() => s);
    loading.set(s, p);
    p.catch(() => loading.delete(s));
  }
  return p;
}

export const DASHBOARD_PAGE = 'dashboard.html';
export const WELCOME_PAGE = 'welcome.html';
export const POPUP_PAGE = 'popup.html';
/** Release notes live in the dashboard. */
export const WHATS_NEW_ROUTE = '#/whats-new';

export const dashboardUrl = () => chrome.runtime.getURL(DASHBOARD_PAGE);

function normalizeRoute(route?: string): string {
  if (!route) return '';
  return route.startsWith('#') ? route : '#' + route.replace(/^\/?/, '/');
}

/**
 * Focuses an existing dashboard tab (navigating it to `route` if given) or creates one.
 * Prefers a dashboard in `windowId`, then in the focused window.
 */
export async function openDashboard(route?: string, opts: { windowId?: number; active?: boolean } = {}): Promise<chrome.tabs.Tab | undefined> {
  const base = dashboardUrl();
  const hash = normalizeRoute(route);
  const active = opts.active !== false;
  let existing: chrome.tabs.Tab | undefined;
  try {
    const all = await chrome.tabs.query({});
    const dashboards = all.filter((t) => (t.url || t.pendingUrl || '').startsWith(base));
    if (dashboards.length) {
      let focusedId: number | undefined;
      try {
        focusedId = (await chrome.windows.getLastFocused())?.id;
      } catch {
        /* no window */
      }
      existing =
        dashboards.find((t) => opts.windowId !== undefined && t.windowId === opts.windowId) ??
        dashboards.find((t) => t.windowId === focusedId) ??
        dashboards[0];
    }
  } catch {
    /* fall through to create */
  }
  if (existing?.id !== undefined) {
    const patch: chrome.tabs.UpdateProperties = {};
    if (active) patch.active = true;
    if (hash) patch.url = base + hash;
    const tab = Object.keys(patch).length ? await chrome.tabs.update(existing.id, patch) : existing;
    if (active) {
      try {
        await chrome.windows.update(existing.windowId, { focused: true });
      } catch {
        /* ignore */
      }
    }
    return tab ?? existing;
  }
  const create: chrome.tabs.CreateProperties = { url: base + hash, active };
  if (opts.windowId !== undefined) create.windowId = opts.windowId;
  return chrome.tabs.create(create);
}

export const ICON = 'icons/icon128.png';
export const SAVED_NOTIFICATION_PREFIX = 'tr-saved:';
export const FAILED_NOTIFICATION_PREFIX = 'tr-failed:';
/** Notification and session-storage key prefix for an incognito save waiting on the user's answer. */
export const INCOGNITO_NOTIFICATION_PREFIX = 'tr-incognito:';

export async function notify(id: string, title: string, message: string, buttons?: { title: string }[]): Promise<void> {
  try {
    const opts: chrome.notifications.NotificationCreateOptions = {
      type: 'basic',
      iconUrl: chrome.runtime.getURL(ICON),
      title,
      message,
    };
    if (buttons) opts.buttons = buttons;
    await chrome.notifications.create(id, opts);
  } catch (e) {
    console.warn('Tabula Rasa: notification failed', e);
  }
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
