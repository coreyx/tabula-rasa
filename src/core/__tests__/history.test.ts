import { describe, expect, it } from 'vitest';
import {
  addHistory,
  clearHistory,
  consumeSavingTabId,
  HISTORY_CAP,
  HISTORY_KEY,
  isHistoryWorthy,
  loadHistory,
  markTabsSaving,
  purgeHistory,
  removeHistory,
  SAVING_TAB_IDS_KEY,
  unmarkTabsSaving,
} from '../history';

const DAY = 24 * 60 * 60 * 1000;

describe('history', () => {
  it('adds entries newest first and loads them', async () => {
    await addHistory({ url: 'https://a.com/', title: 'A', closedAt: 1000 });
    const [b] = await addHistory({ url: 'https://b.com/', title: '', favIconUrl: 'https://b.com/f.ico', closedAt: 2000 });
    expect(b.id).toBeTruthy();
    expect(b.title).toBe('https://b.com/');
    const list = await loadHistory();
    expect(list.map((e) => e.url)).toEqual(['https://b.com/', 'https://a.com/']);
    expect(list[0].favIconUrl).toBe('https://b.com/f.ico');
    expect(list[1].favIconUrl).toBeUndefined();
  });

  it('handles concurrent adds without losing entries', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => addHistory({ url: `https://x${i}.com/`, title: 'x', closedAt: i })));
    expect(await loadHistory()).toHaveLength(20);
  });

  it('caps at 5,000 entries, dropping the oldest', async () => {
    const batch = Array.from({ length: HISTORY_CAP + 10 }, (_, i) => ({ url: `https://e${i}.com/`, title: 't', closedAt: i }));
    await addHistory(batch);
    const list = await loadHistory();
    expect(list).toHaveLength(HISTORY_CAP);
    expect(list.at(-1)!.closedAt).toBe(10);
    expect(await addHistory([])).toEqual([]);
  });

  it('ignores malformed stored data', async () => {
    await chrome.storage.local.set({ [HISTORY_KEY]: [{ nope: 1 }, { id: 'a', url: 'u', title: 't', closedAt: 1 }] });
    expect(await loadHistory()).toHaveLength(1);
    await chrome.storage.local.set({ [HISTORY_KEY]: 'bad' });
    expect(await loadHistory()).toEqual([]);
  });

  it('removes, clears and purges', async () => {
    const now = 100 * DAY;
    await addHistory([
      { id: 'old', url: 'https://old.com/', title: 'o', closedAt: now - 31 * DAY },
      { id: 'mid', url: 'https://mid.com/', title: 'm', closedAt: now - 10 * DAY },
      { id: 'new', url: 'https://new.com/', title: 'n', closedAt: now },
    ]);
    expect(await purgeHistory(30, now)).toBe(1);
    expect(await purgeHistory(30, now)).toBe(0);
    await removeHistory(['mid', 'missing']);
    expect((await loadHistory()).map((e) => e.id)).toEqual(['new']);
    await removeHistory(['missing']);
    await clearHistory();
    expect(await loadHistory()).toEqual([]);
  });

  it('knows which URLs are worth keeping', () => {
    expect(isHistoryWorthy('https://a.com')).toBe(true);
    expect(isHistoryWorthy('http://a.com')).toBe(true);
    expect(isHistoryWorthy('file:///tmp/x.html')).toBe(true);
    expect(isHistoryWorthy('chrome://settings')).toBe(false);
    expect(isHistoryWorthy(undefined)).toBe(false);
  });

  it('tracks tab ids being closed by a save', async () => {
    await markTabsSaving([1, 2, 3]);
    await markTabsSaving([]);
    expect(await consumeSavingTabId(2)).toBe(true);
    expect(await consumeSavingTabId(2)).toBe(false);
    await unmarkTabsSaving([3, 99]);
    const raw = await chrome.storage.session.get(SAVING_TAB_IDS_KEY);
    expect(raw[SAVING_TAB_IDS_KEY]).toEqual([1]);
  });
});
