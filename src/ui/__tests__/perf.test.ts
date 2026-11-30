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
