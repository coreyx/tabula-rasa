/** AC 25.2 in real Chromium, contrast included: axe finds no serious or critical WCAG 2.1 AA problems in either theme. */
import AxeBuilder from '@axe-core/playwright';
import { expect, seed, test } from './fixtures';
import { benchLibrary } from './bench';

const views = ['saved', 'closed', 'stats', 'backups', 'settings', 'import'];

for (const colorScheme of ['light', 'dark'] as const) {
  test(`no serious axe violations in the ${colorScheme} theme`, async ({ dashboard: page, extensionId }) => {
    await page.emulateMedia({ colorScheme });
    await seed(page, benchLibrary(6, 3));
    for (const view of views) {
      await page.goto(`chrome-extension://${extensionId}/dashboard.html#/${view}`);
      await page.getByRole('main').waitFor();
      const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${view}: ${v.id} at ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      expect(bad).toEqual([]);
    }
  });
}
