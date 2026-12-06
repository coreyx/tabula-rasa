/**
 * AC 26.1 in real Chromium: with 20,000 saved tabs the dashboard's first render stays under 500 ms and a search
 * keystroke shows results within the 120 ms typing pause plus 100 ms of work.
 */
import { benchLibrary } from './bench';
import { expect, seed, test } from './fixtures';

// The budgets are for a mid-range laptop and are checked exactly when run locally (`npm run e2e`). Shared CI runners
// are slower and vary a lot from run to run (the first card took 716 to 1,175 ms there against 400 to 500 ms locally),
// so CI allows three times the time: still far below what a real regression such as rendering every group at once
// costs, without failing on a slow runner.
const slack = process.env.CI ? 3 : 1;

test('20,000 tabs render and search within budget', async ({ dashboard: page }) => {
  test.setTimeout(90_000);
  await seed(page, benchLibrary());
  // Measure the reload in the page itself: navigation start to the first group card on screen.
  await page.reload();
  await page.locator('.group-card').first().waitFor();
  const firstCard = await page.evaluate(() => performance.now());
  console.info(`20k tabs: first group card after ${firstCard.toFixed(0)} ms`);
  expect(firstCard).toBeLessThan(500 * slack);

  const search = page.getByRole('searchbox', { name: 'Search' });
  await search.focus();
  const ms = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const input = document.querySelector<HTMLInputElement>('input[type="search"]')!;
        const before = document.querySelector('.footer-totals, .group-list')?.textContent;
        const t0 = performance.now();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(input, 'topic 42');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        const check = () => {
          const now = document.querySelector('.footer-totals, .group-list')?.textContent;
          if (now !== before) requestAnimationFrame(() => resolve(performance.now() - t0));
          else if (performance.now() - t0 > 5000) resolve(Infinity);
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }),
  );
  console.info(`20k tabs: search results shown after ${ms.toFixed(0)} ms`);
  expect(ms).toBeLessThan(120 + 100 * slack);
});
