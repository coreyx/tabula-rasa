import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { LibraryState } from '../core/model';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, watchSettings, type Settings } from '../core/settings';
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

let settingsCache: Settings = DEFAULT_SETTINGS;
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

/** Applies theme/style/density/motion settings to <html>. */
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
