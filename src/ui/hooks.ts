import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { LibraryState } from '../core/model';
import { DEFAULT_SETTINGS, loadSettings, normalizeSettings, saveSettings, watchSettings, type Settings } from '../core/settings';
import type { Store } from '../core/store';

/** Subscribes to the store and returns the current library state (re-renders on every change). */
export function useLibrary(store: Store): LibraryState {
  const subscribe = useCallback((cb: () => void) => store.subscribe(() => cb()), [store]);
  return useSyncExternalStore(subscribe, () => store.getState());
}

export function useUndoState(store: Store) {
  useLibrary(store);
  return { canUndo: store.canUndo(), canRedo: store.canRedo(), undoLabel: store.lastUndoLabel(), redoLabel: store.lastRedoLabel() };
}

/**
 * localStorage key for a copy of the appearance settings. public/theme-init.js reads it synchronously to
 * style the page before its first paint, since chrome.storage can't be read that early. chrome.storage
 * stays the source of truth: this copy is rewritten whenever settings are applied.
 */
export const APPEARANCE_KEY = 'tr.appearance';

type Appearance = Pick<Settings, 'theme' | 'style' | 'density' | 'reduceMotion'>;

/** Settings seeded with the saved appearance copy, or the defaults when there is none or it can't be read. */
export function readAppearanceCopy(): Settings {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
    const { theme, style, density, reduceMotion } = raw as Partial<Appearance>;
    return normalizeSettings({ theme, style, density, reduceMotion });
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function writeAppearanceCopy(copy: Appearance) {
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(copy));
  } catch {
    // Storage can be unavailable or full; the page then falls back to the system theme until settings load.
  }
}

// Start from the saved appearance so the first render doesn't switch back to the defaults while
// loadSettings() is still reading chrome.storage.
let settingsCache: Settings = readAppearanceCopy();
const settingsListeners = new Set<() => void>();
let settingsWatching = false;
function ensureSettingsWatch() {
  if (settingsWatching) return;
  settingsWatching = true;
  void loadSettings().then((s) => {
    settingsCache = s;
    settingsListeners.forEach((l) => l());
  });
  watchSettings((s) => {
    settingsCache = s;
    settingsListeners.forEach((l) => l());
  });
}
/** Test helper. */
export function resetSettingsCache(s: Settings = DEFAULT_SETTINGS) {
  settingsCache = s;
  settingsWatching = false;
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  ensureSettingsWatch();
  const s = useSyncExternalStore(
    (cb) => {
      settingsListeners.add(cb);
      return () => settingsListeners.delete(cb);
    },
    () => settingsCache,
  );
  const set = useCallback((patch: Partial<Settings>) => {
    settingsCache = { ...settingsCache, ...patch };
    settingsListeners.forEach((l) => l());
    void saveSettings(patch);
  }, []);
  return [s, set];
}

/** Applies theme/style/density/motion settings to <html> and keeps the early-paint copy in step. */
export function useApplyAppearance(s: Settings) {
  useEffect(() => {
    const root = document.documentElement;
    const mqDark = window.matchMedia?.('(prefers-color-scheme: dark)');
    const mqMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const dark = s.theme === 'dark' || (s.theme === 'system' && !!mqDark?.matches);
      root.dataset.theme = dark ? 'dark' : 'light';
      root.dataset.style = s.style;
      root.dataset.density = s.density;
      root.dataset.motion = s.reduceMotion === 'on' || (s.reduceMotion === 'system' && mqMotion?.matches) ? 'reduce' : 'full';
      writeAppearanceCopy({ theme: s.theme, style: s.style, density: s.density, reduceMotion: s.reduceMotion });
    };
    apply();
    mqDark?.addEventListener?.('change', apply);
    mqMotion?.addEventListener?.('change', apply);
    return () => {
      mqDark?.removeEventListener?.('change', apply);
      mqMotion?.removeEventListener?.('change', apply);
    };
  }, [s.theme, s.style, s.density, s.reduceMotion]);
}

/** Hash route like "#/saved?q=foo" -> { path: 'saved', params }. */
export function useHashRoute(): [{ path: string; params: URLSearchParams }, (path: string, params?: Record<string, string>) => void] {
  const read = () => {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, qs] = h.split('?');
    return { path: path || 'saved', params: new URLSearchParams(qs ?? '') };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = useCallback((path: string, params?: Record<string, string>) => {
    const qs = params && Object.keys(params).length ? '?' + new URLSearchParams(params).toString() : '';
    location.hash = '#/' + path + qs;
  }, []);
  return [route, go];
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function useLatest<T>(v: T) {
  const r = useRef(v);
  r.current = v;
  return r;
}

export function useStableMemo<T>(fn: () => T, deps: unknown[]): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(fn, deps);
}
