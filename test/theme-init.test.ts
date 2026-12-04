/**
 * The early appearance script (public/theme-init.js) and the copy of the appearance settings it reads:
 * the script picks the right theme, style, density and motion before the first paint, the pages load it
 * where it can run in time, and the React side writes and starts from the same copy.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '../src/core/settings';
import {
  APPEARANCE_KEY,
  readAppearanceCopy,
  resetSettingsCache,
  useApplyAppearance,
  useSettings,
} from '../src/ui/hooks';

const root = resolve(import.meta.dirname, '..');
const script = readFileSync(resolve(root, 'public/theme-init.js'), 'utf8');

/** Stubs prefers-color-scheme and prefers-reduced-motion for the script and the hook. */
function stubSystem({ dark = false, reduceMotion = false } = {}) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('prefers-color-scheme: dark')
      ? dark
      : query.includes('prefers-reduced-motion')
        ? reduceMotion
        : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

/** Runs the script as a classic script would, then returns what it set on <html>. */
function runScript() {
  new Function(script)();
  const { theme, style, density, motion } = document.documentElement.dataset;
  return { theme, style, density, motion };
}

const save = (copy: unknown) =>
  localStorage.setItem(APPEARANCE_KEY, typeof copy === 'string' ? copy : JSON.stringify(copy));

beforeEach(() => {
  localStorage.clear();
  for (const k of ['theme', 'style', 'density', 'motion']) delete document.documentElement.dataset[k];
  stubSystem();
});

afterEach(() => {
  // jsdom has no matchMedia of its own; leave it as other tests expect.
  delete (window as { matchMedia?: unknown }).matchMedia;
  resetSettingsCache();
});

describe('theme-init.js', () => {
  it('applies a saved Dark theme on a light system', () => {
    save({ theme: 'dark', style: 'bold', density: 'comfortable', reduceMotion: 'system' });
    expect(runScript()).toEqual({ theme: 'dark', style: 'bold', density: 'comfortable', motion: 'full' });
  });

  it('applies a saved Light theme on a dark system', () => {
    stubSystem({ dark: true });
    save({ theme: 'light' });
    expect(runScript().theme).toBe('light');
  });

  it('follows the system when the saved theme is Match my system', () => {
    save({ theme: 'system' });
    expect(runScript().theme).toBe('light');
    stubSystem({ dark: true });
    expect(runScript().theme).toBe('dark');
  });

  it('follows a dark system when nothing has been saved yet', () => {
    stubSystem({ dark: true });
    expect(runScript()).toEqual({ theme: 'dark', style: 'bold', density: 'comfortable', motion: 'full' });
  });

  it('falls back to the defaults for a corrupt copy or unknown values, without throwing', () => {
    save('{not json');
    expect(runScript()).toEqual({ theme: 'light', style: 'bold', density: 'comfortable', motion: 'full' });
    save({ theme: 'purple', style: 42, density: null, reduceMotion: 'sometimes' });
    expect(runScript()).toEqual({ theme: 'light', style: 'bold', density: 'comfortable', motion: 'full' });
    save('"dark"');
    expect(runScript().theme).toBe('light');
  });

  it('applies Minimal style, Compact density and reduced motion', () => {
    save({ theme: 'light', style: 'minimal', density: 'compact', reduceMotion: 'on' });
    expect(runScript()).toEqual({ theme: 'light', style: 'minimal', density: 'compact', motion: 'reduce' });
    save({ reduceMotion: 'system' });
    stubSystem({ reduceMotion: true });
    expect(runScript().motion).toBe('reduce');
    save({ reduceMotion: 'off' });
    expect(runScript().motion).toBe('full');
  });

  it('still runs when localStorage cannot be read', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    stubSystem({ dark: true });
    expect(runScript().theme).toBe('dark');
    get.mockRestore();
  });

  it('reads the same key the pages write', () => {
    expect(script).toContain(`'${APPEARANCE_KEY}'`);
  });
});

describe('pages', () => {
  for (const page of ['dashboard', 'sidepanel', 'popup', 'welcome']) {
    it(`${page}.html loads theme-init.js as a classic script at the top of <head>`, () => {
      const html = readFileSync(resolve(root, `src/pages/${page}.html`), 'utf8');
      const head = html.slice(0, html.indexOf('</head>'));
      const at = head.indexOf('<script src="theme-init.js"></script>');
      expect(at).toBeGreaterThan(-1);
      // Nothing that could style or render the page comes before it.
      expect(head.slice(0, at)).not.toMatch(/<script|<link[^>]*stylesheet|<style/);
    });
  }
});

describe('appearance copy', () => {
  const dark: Settings = {
    ...DEFAULT_SETTINGS,
    theme: 'dark',
    style: 'minimal',
    density: 'compact',
    reduceMotion: 'on',
  };

  it('is written whenever the appearance is applied', () => {
    renderHook(() => useApplyAppearance(dark));
    expect(JSON.parse(localStorage.getItem(APPEARANCE_KEY)!)).toEqual({
      theme: 'dark',
      style: 'minimal',
      density: 'compact',
      reduceMotion: 'on',
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('is what the script then applies', () => {
    renderHook(() => useApplyAppearance(dark));
    for (const k of ['theme', 'style', 'density', 'motion']) delete document.documentElement.dataset[k];
    expect(runScript()).toEqual({ theme: 'dark', style: 'minimal', density: 'compact', motion: 'reduce' });
  });

  it('seeds the settings cache, so the first render keeps the saved look', async () => {
    save({ theme: 'dark', style: 'minimal', density: 'compact', reduceMotion: 'on' });
    expect(readAppearanceCopy()).toMatchObject({
      theme: 'dark',
      style: 'minimal',
      density: 'compact',
      reduceMotion: 'on',
    });

    // The module reads the copy when it loads, so load a fresh one.
    vi.resetModules();
    const fresh = await import('../src/ui/hooks');
    const { result } = renderHook(() => fresh.useSettings());
    expect(result.current[0].theme).toBe('dark');
    expect(result.current[0].style).toBe('minimal');
    await act(async () => {});
  });

  it('falls back to the defaults when there is no usable copy', () => {
    expect(readAppearanceCopy()).toEqual(DEFAULT_SETTINGS);
    save('{not json');
    expect(readAppearanceCopy()).toEqual(DEFAULT_SETTINGS);
    save({ theme: 'purple' });
    expect(readAppearanceCopy().theme).toBe('system');
  });

  it('keeps useSettings working with the copy in place', () => {
    save({ theme: 'dark' });
    resetSettingsCache(readAppearanceCopy());
    const { result } = renderHook(() => useSettings());
    expect(result.current[0].theme).toBe('dark');
  });
});
