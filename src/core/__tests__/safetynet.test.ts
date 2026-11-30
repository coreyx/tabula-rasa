import { describe, expect, it } from 'vitest';
import { emptyState, type LibraryState } from '../model';
import { createGroup } from '../ops';
import {
  getSyncRestoreOffer,
  itemsBytes,
  mirrorGroupsToState,
  packMirror,
  readSyncMirror,
  recentGroups,
  SN_BUDGET_BYTES,
  SN_ITEM_BYTES,
  SN_META_KEY,
  syncRestoreOffer,
  unpackMirror,
  type MirrorMeta,
} from '../safetynet';
import { tab } from './fixtures';

function bigLibrary(groups: number, tabsPer: number): LibraryState {
  let s = emptyState();
  for (let g = 0; g < groups; g++) {
    const tabs = Array.from({ length: tabsPer }, (_, i) => tab(`https://example${g}.com/some/long/path/${i}?q=${'x'.repeat(40)}`, `Title "${g}-${i}" é`));
    s = createGroup(s, { id: 'g' + g, title: 'Group ' + g, tabs, createdAt: 1000 + g });
    s.groups['g' + g] = { ...s.groups['g' + g], updatedAt: 1000 + g };
  }
  return s;
}

describe('sync safety net packing', () => {
  it('round-trips a small library, newest group first', () => {
    const s = bigLibrary(3, 2);
    const items = packMirror(s, 5);
    const meta = items[SN_META_KEY] as MirrorMeta;
    expect(meta).toMatchObject({ v: 1, at: 5, groups: 3, tabs: 6, totalGroups: 3, chunks: 1 });
    const m = unpackMirror(items)!;
    expect(m.groups.map((g) => g.title)).toEqual(['Group 2', 'Group 1', 'Group 0']);
    expect(m.groups[0].tabs[1]).toEqual({ url: s.groups.g2.tabs[1].url, title: s.groups.g2.tabs[1].title });
  });

  it('stays within 90 KB total and 8 KB per item, trimming the oldest groups', () => {
    const s = bigLibrary(60, 40);
    const items = packMirror(s, 1);
    expect(itemsBytes(items)).toBeLessThanOrEqual(SN_BUDGET_BYTES);
    const enc = new TextEncoder();
    for (const [k, v] of Object.entries(items)) expect(enc.encode(k).length + enc.encode(JSON.stringify(v)).length).toBeLessThanOrEqual(8192);
    const meta = items[SN_META_KEY] as MirrorMeta;
    expect(meta.groups).toBeGreaterThan(0);
    expect(meta.groups).toBeLessThan(60);
    expect(meta.totalGroups).toBe(60);
    const m = unpackMirror(items)!;
    expect(m.groups[0].title).toBe('Group 59');
    expect(m.groups.at(-1)!.title).toBe(`Group ${60 - meta.groups}`);
    // A group bigger than one item is split across chunks and reassembled whole.
    expect(m.groups.every((g) => g.tabs.length === 40)).toBe(true);
    expect(meta.chunks).toBeGreaterThan(1);
    expect(SN_ITEM_BYTES).toBeLessThan(8192);
  });

  it('skips empty groups and handles an empty library', () => {
    const s = createGroup(emptyState(), { id: 'e', tabs: [] });
    expect(recentGroups(s)).toEqual([]);
    const m = unpackMirror(packMirror(s))!;
    expect(m.groups).toEqual([]);
    expect(unpackMirror({})).toBeNull();
    expect(unpackMirror({ [SN_META_KEY]: { v: 1, at: 1, chunks: 2 }, 'sn:0': 'bad', 'sn:1': [[0, 't', 1, [[1, 2], ['u']]], 'x'] })!.groups).toEqual([
      { title: 't', createdAt: 1, tabs: [{ url: 'u', title: 'u' }] },
    ]);
  });

  it('offers a restore only when the local library is empty and the mirror has groups', async () => {
    const lib = bigLibrary(2, 1);
    const mirror = unpackMirror(packMirror(lib))!;
    expect(syncRestoreOffer(emptyState(), mirror)).toHaveLength(2);
    expect(syncRestoreOffer(null, mirror)).toHaveLength(2);
    expect(syncRestoreOffer(lib, mirror)).toBeNull();
    expect(syncRestoreOffer(emptyState(), null)).toBeNull();
    expect(await getSyncRestoreOffer(emptyState())).toBeNull();
    await chrome.storage.sync.set(packMirror(lib));
    expect((await readSyncMirror())!.groups).toHaveLength(2);
    expect(await getSyncRestoreOffer(emptyState())).toHaveLength(2);
  });

  it('converts mirror groups back into a library, newest on top', () => {
    const s = mirrorGroupsToState([
      { title: 'New', createdAt: 2, tabs: [{ url: 'https://a.com/', title: '' }] },
      { title: 'Old', createdAt: 1, tabs: [] },
    ]);
    const groups = Object.values(s.groups).sort((a, b) => a.order - b.order);
    expect(groups.map((g) => g.title)).toEqual(['New', 'Old']);
    expect(groups[0].tabs[0]).toMatchObject({ url: 'https://a.com/', title: 'https://a.com/' });
  });
});
