/**
 * The side panel at narrow widths, in real Chromium: each group header reflows so no control covers the
 * title or meta text, nothing spills out of its card, and the panel never scrolls sideways. Wide dashboard
 * cards keep every inline action (AC 3.2).
 */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

const now = Date.now();
const tab = (id: string) => ({ id, url: `https://example.com/${id}`, title: `Example page ${id}` });
const group = (
  id: string,
  title: string,
  folderId: string | null,
  order: number,
  extra: Record<string, unknown> = {},
) => ({
  id,
  title,
  folderId,
  order,
  createdAt: now - order * 60_000,
  updatedAt: now,
  tagIds: [],
  tabs: [tab(id + 'a'), tab(id + 'b')],
  ...extra,
});

/** A long title in a nested folder with tags, a starred and locked group, and a plain unfiled one. */
const library = {
  core: {
    version: 1,
    folders: {
      work: { id: 'work', name: 'Client work', parentId: null, order: 1, createdAt: 1 },
      research: { id: 'research', name: 'Quarterly research archive', parentId: 'work', order: 1, createdAt: 1 },
    },
    tags: {
      reading: { id: 'reading', name: 'reading list', color: '#2563eb', order: 1 },
      later: { id: 'later', name: 'follow up later', color: '#16a34a', order: 2 },
    },
    deletedDefaultTags: [],
  },
  'g:g1': group('g1', 'A very long group title that has to shorten in a narrow panel', 'research', 1, {
    tagIds: ['reading', 'later'],
  }),
  'g:g2': group('g2', 'Starred and locked', 'work', 2, { starred: true, locked: true }),
  'g:g3': group('g3', 'Plain', null, 3),
};

/** Writes the library and settings through the extension's own storage. */
async function seedStorage(page: Page, settings: Record<string, unknown>) {
  await page.evaluate(
    async ([data, s]) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ ...data, settings: s });
    },
    [library, settings] as const,
  );
}

/** Opens the side panel page in its own tab at the given width. */
async function openPanel(context: BrowserContext, extensionId: string, width: number) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.locator('.group-card')).toHaveCount(3);
  return page;
}

/**
 * Measures every group card and returns a description of each layout problem found. Text is measured
 * per text node and clipped to any ancestor that hides overflow, so text an ellipsis cuts short counts
 * only where it is actually painted.
 */
function layoutProblems(): string[] {
  const out: string[] = [];
  const tol = 0.5;
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const meets = (a: DOMRect, b: DOMRect) =>
    a.left < b.right - tol && b.left < a.right - tol && a.top < b.bottom - tol && b.top < a.bottom - tol;
  const label = (el: Element) => el.getAttribute('aria-label') || el.textContent?.trim() || el.className;

  /** The painted rectangles of the text under `root`, after clipping by overflow-hiding ancestors. */
  const paintedText = (root: Element) => {
    const rects: { rect: DOMRect; text: string }[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent?.trim();
      if (!text) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const raw of range.getClientRects()) {
        let { left, top, right, bottom } = raw;
        for (let el = n.parentElement; el && el !== root.parentElement; el = el.parentElement) {
          if (getComputedStyle(el).overflowX === 'visible') continue;
          const c = el.getBoundingClientRect();
          left = Math.max(left, c.left);
          right = Math.min(right, c.right);
          top = Math.max(top, c.top);
          bottom = Math.min(bottom, c.bottom);
        }
        if (right - left > tol && bottom - top > tol)
          rects.push({ rect: new DOMRect(left, top, right - left, bottom - top), text });
      }
    }
    return rects;
  };

  if (document.documentElement.scrollWidth > window.innerWidth + 1)
    out.push(`page scrolls sideways (${document.documentElement.scrollWidth}px > ${window.innerWidth}px)`);

  for (const card of document.querySelectorAll<HTMLElement>('.group-card')) {
    const name = card.getAttribute('aria-label');
    const cardBox = card.getBoundingClientRect();
    const head = card.querySelector<HTMLElement>('.group-head')!;
    const titles = head.querySelector<HTMLElement>('.group-titles')!;
    const titlesBox = titles.getBoundingClientRect();

    if (card.scrollWidth > card.clientWidth + 1) out.push(`${name}: card overflows sideways`);
    if (head.scrollWidth > head.clientWidth + 1) out.push(`${name}: header overflows sideways`);
    if (titlesBox.width < 48) out.push(`${name}: title column is only ${Math.round(titlesBox.width)}px wide`);

    for (const item of titles.querySelectorAll('.group-meta > *')) {
      const r = item.getBoundingClientRect();
      if (r.right > titlesBox.right + tol || r.left < titlesBox.left - tol)
        out.push(`${name}: meta item "${label(item)}" spills out of its column`);
    }

    const controls = [...head.querySelectorAll<HTMLElement>('button, input, [role="checkbox"]')].filter(
      (el) => !titles.contains(el) && shown(el),
    );
    const text = paintedText(titles);
    for (const control of controls) {
      const r = control.getBoundingClientRect();
      if (r.left < cardBox.left - tol || r.right > cardBox.right + tol)
        out.push(`${name}: "${label(control)}" sticks out of the card`);
      for (const t of text) if (meets(r, t.rect)) out.push(`${name}: "${label(control)}" covers the text "${t.text}"`);
    }
    for (let i = 0; i < controls.length; i++)
      for (let j = i + 1; j < controls.length; j++)
        if (
          !controls[i].contains(controls[j]) &&
          !controls[j].contains(controls[i]) &&
          meets(controls[i].getBoundingClientRect(), controls[j].getBoundingClientRect())
        )
          out.push(`${name}: "${label(controls[i])}" overlaps "${label(controls[j])}"`);
  }
  return out;
}

const looks = [
  { theme: 'light', style: 'bold' },
  { theme: 'dark', style: 'minimal' },
];

for (const look of looks) {
  for (const width of [280, 320, 360]) {
    test(`group cards reflow at ${width}px (${look.style}, ${look.theme})`, async ({
      context,
      dashboard,
      extensionId,
    }) => {
      await seedStorage(dashboard, look);
      const page = await openPanel(context, extensionId, width);

      expect(await page.evaluate(layoutProblems)).toEqual([]);

      // The main actions stay on every card, with their names; the lesser ones wait in More.
      for (const card of await page.locator('.group-card').all()) {
        await expect(card.locator('.group-actions').getByRole('button', { name: 'Restore' })).toBeVisible();
        await expect(card.locator('.group-actions').getByRole('button', { name: /^More for/ })).toBeVisible();
        await expect(card.locator('.group-actions .act-lock')).toBeHidden();
        await expect(card.locator('.group-actions .act-delete')).toBeHidden();
      }
      // A starred group still shows its star.
      await expect(
        page
          .locator('.group-card', { hasText: 'Starred and locked' })
          .locator('.group-actions')
          .getByRole('button', { name: 'Unstar' }),
      ).toBeVisible();
      await expect(page.locator('.group-card', { hasText: 'Plain' }).locator('.group-actions .act-star')).toBeHidden();
    });
  }
}

test('wide dashboard cards keep every inline action', async ({ dashboard }) => {
  await seedStorage(dashboard, {});
  await dashboard.setViewportSize({ width: 1280, height: 900 });
  await dashboard.reload();
  await expect(dashboard.locator('.group-card')).toHaveCount(3);
  expect(await dashboard.evaluate(layoutProblems)).toEqual([]);
  const plain = dashboard.locator('.group-card', { hasText: 'Plain' });
  for (const cls of ['act-star', 'act-lock', 'act-delete'])
    await expect(plain.locator(`.group-actions .${cls}`)).toBeVisible();
  await expect(plain.locator('.group-actions .btn .label')).toBeVisible();
});
