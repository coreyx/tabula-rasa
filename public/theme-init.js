/**
 * Applies the saved appearance (theme, style, density, motion) to <html> before the page first paints.
 *
 * chrome.storage can only be read asynchronously, which is after the first paint, so the pages keep a
 * synchronous copy of these four settings in localStorage (written by useApplyAppearance in
 * src/ui/hooks.ts). This file runs as a classic script from each page's <head>: inline scripts are
 * blocked by the extension's content security policy, and module or deferred scripts can run after the
 * first paint. Keep the allowed values in step with normalizeSettings in src/core/settings.ts.
 */
(function applyEarlyAppearance() {
  const KEY = 'tr.appearance';
  const ALLOWED = {
    theme: ['system', 'light', 'dark'],
    style: ['bold', 'minimal'],
    density: ['comfortable', 'compact'],
    reduceMotion: ['system', 'on', 'off'],
  };
  const s = { theme: 'system', style: 'bold', density: 'comfortable', reduceMotion: 'system' };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && typeof saved === 'object') {
      for (const k of Object.keys(ALLOWED)) {
        if (ALLOWED[k].includes(saved[k])) s[k] = saved[k];
      }
    }
  } catch {
    // Unreadable or corrupt copy: fall back to the defaults; settings load later and correct it.
  }
  const matches = (q) => {
    try {
      return !!window.matchMedia && window.matchMedia(q).matches;
    } catch {
      return false;
    }
  };
  const root = document.documentElement;
  root.dataset.theme =
    s.theme === 'dark' || (s.theme === 'system' && matches('(prefers-color-scheme: dark)')) ? 'dark' : 'light';
  root.dataset.style = s.style;
  root.dataset.density = s.density;
  root.dataset.motion =
    s.reduceMotion === 'on' || (s.reduceMotion === 'system' && matches('(prefers-reduced-motion: reduce)'))
      ? 'reduce'
      : 'full';
})();
