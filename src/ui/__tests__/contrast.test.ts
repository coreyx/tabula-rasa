/**
 * AC 25.2: text colours meet WCAG AA (4.5:1) against the surfaces they sit on, in both themes. jsdom can't run axe's
 * colour-contrast check, so this reads the theme tokens and checks the pairs the UI actually uses.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const styles = resolve(import.meta.dirname, '..', 'styles');
const theme = readFileSync(resolve(styles, 'theme.css'), 'utf8');
const app = readFileSync(resolve(styles, 'app.css'), 'utf8');

/** Hex colour tokens declared in the first block that starts with `selector`. */
function tokens(selector: string): Record<string, string> {
  const start = theme.indexOf(selector + ' {');
  const body = theme.slice(start, theme.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1], m[2]]));
}

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const light = tokens(':root');
const themes = { light, dark: { ...light, ...tokens(":root[data-theme='dark']") } };

const pairs: Array<[string, string]> = [
  ...['text', 'text-2', 'text-3'].flatMap((fg) => ['bg', 'surface', 'surface-2'].map((bg) => [fg, bg] as [string, string])),
  ['primary', 'bg'],
  ['primary', 'surface'],
  ['text', 'selected'],
  // Muted text on a selected or active row is drawn in --text-2 (see the override in app.css).
  ['text-2', 'selected'],
  ['on-primary', 'primary'],
];

describe('theme contrast', () => {
  for (const [name, t] of Object.entries(themes)) {
    it.each(pairs)(`${name}: %s on %s is at least 4.5:1`, (fg, bg) => {
      expect(ratio(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('swaps muted text for secondary text on selected and active rows', () => {
    expect(app).toMatch(/\.tree-row\.active,[^{]*\.group-card\.selected,[^{]*\.tab-row\.selected[^{]*\{\s*--text-3:\s*var\(--text-2\)/);
  });
});
