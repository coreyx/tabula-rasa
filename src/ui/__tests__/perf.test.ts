/** Rough performance guard: a 20,000-tab library must filter, search and sort fast enough to stay interactive. */
import { describe, expect, it } from 'vitest';
import { emptyState, type LibraryState, type SavedTab } from '../../core/model';
import { createFolder } from '../../core/ops';
import { computeVisible } from '../library/visible';

function bigLibrary(groups = 1000, perGroup = 20): LibraryState {
  let s = emptyState();
  for (let f = 0; f < 50; f++) s = createFolder(s, { id: 'f' + f, name: 'Folder ' + f });
  const gs: LibraryState['groups'] = {};
  for (let g = 0; g < groups; g++) {
    const tabs: SavedTab[] = [];
    for (let t = 0; t < perGroup; t++) tabs.push({ id: `t${g}_${t}`, url: `https://site${t % 97}.example.com/page/${g}/${t}`, title: `Article ${g}-${t} about topic ${(g * t) % 311}` });
    gs['g' + g] = { id: 'g' + g, title: 'Group ' + g, folderId: 'f' + (g % 50), order: g, createdAt: g, updatedAt: g, tagIds: [], tabs };
  }
  return { ...s, groups: gs };
}

const time = (fn: () => void) => {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
};

describe('20,000 tabs', () => {
  const state = bigLibrary();
  const base = { state, folder: 'all' as const, query: '', tagFilter: [], groupSort: 'manual' as const, tabSort: 'manual' as const };

  it('builds the All view, a search and a sorted folder view quickly', () => {
    computeVisible(base); // warm up
    const all = time(() => expect(computeVisible(base).tabCount).toBe(20000));
    const search = time(() => expect(computeVisible({ ...base, query: 'topic 42' }).tabCount).toBeGreaterThan(0));
    const sorted = time(() => computeVisible({ ...base, folder: 'f7', groupSort: 'title' }));
    // Generous limits so slow CI machines pass; locally these take a few tens of milliseconds.
    expect(all).toBeLessThan(400);
    expect(search).toBeLessThan(400);
    expect(sorted).toBeLessThan(200);
    console.info(`20k tabs: all ${all.toFixed(1)} ms, search ${search.toFixed(1)} ms, sorted folder ${sorted.toFixed(1)} ms`);
  });
});

describe('20,000 tabs on the dashboard', () => {
  it('renders only the first slice and applies a search', { timeout: 30_000 }, async () => {
    const { act, render, screen } = await import('@testing-library/react');
    const { createElement } = await import('react');
    const { Store, stateToKeys } = await import('../../core/store');
    const { Dashboard } = await import('../dashboard/Dashboard');
    const { resetSettingsCache } = await import('../hooks');
    await chrome.storage.local.set(stateToKeys(bigLibrary()));
    resetSettingsCache();
    const store = new Store();
    await store.load();
    const t0 = performance.now();
    render(createElement(Dashboard, { store }));
    await screen.findAllByRole('region', {}, { timeout: 5000 });
    const first = performance.now() - t0;
    const input = screen.getByRole('searchbox', { name: 'Search' });
    const { fireEvent } = await import('@testing-library/react');
    const t1 = performance.now();
    await act(async () => {
      fireEvent.change(input, { target: { value: 'topic 42' } });
      await new Promise((r) => setTimeout(r, 130)); // the search waits for a 120 ms typing pause
    });
    const search = performance.now() - t1 - 130;
    console.info(`20k tabs in jsdom: first render ${first.toFixed(0)} ms, search ${search.toFixed(0)} ms`);
    // jsdom with React's development build is many times slower than Chromium running the production build, and its
    // timings swing with machine load, so this only catches order-of-magnitude regressions (such as rendering every
    // group at once). The real budgets (500 ms, 100 ms) are checked in e2e/perf.spec.ts.
    expect(first).toBeLessThan(8000);
    expect(search).toBeLessThan(8000);
    expect(document.querySelectorAll('.tab-row').length).toBeLessThan(2000);
  });
});
