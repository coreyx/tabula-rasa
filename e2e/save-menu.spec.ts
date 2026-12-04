/**
 * The toolbar save menu (the popup shown when the toolbar click is set to open it), in real Chromium: it opens
 * at its full width and every save button keeps its label inside its border, in two looks.
 *
 * Playwright doesn't hand back an action popup as a page, so the test opens it from the service worker and
 * measures it from the dashboard through chrome.extension.getViews, which returns the popup's own window.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

const now = Date.now();

/** One starred group, so the popup shows its starred list under the save buttons. */
const library = {
  core: { version: 1, folders: {}, tags: {}, deletedDefaultTags: [] },
  'g:g1': {
    id: 'g1',
    title: 'Reading for the week',
    folderId: null,
    order: 1,
    createdAt: now,
    updatedAt: now,
    tagIds: [],
    starred: true,
    tabs: [
      { id: 'g1a', url: 'https://example.com/a', title: 'Example page A' },
      { id: 'g1b', url: 'https://example.com/b', title: 'Example page B' },
    ],
  },
};

/** Writes the library and the settings, with the toolbar click set to open the save menu. */
async function seedStorage(page: Page, look: Record<string, unknown>) {
  await page.evaluate(
    async ([data, s]) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ ...data, settings: s });
    },
    [library, { ...look, toolbarAction: 'popup' }] as const,
  );
}

/** Opens the toolbar popup the way a click on the toolbar button would. */
async function openPopup(context: BrowserContext, dashboard: Page) {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  await dashboard.bringToFront();
  await worker.evaluate(async () => {
    await chrome.action.setPopup({ popup: 'popup.html' });
    await chrome.action.openPopup();
  });
}

interface PopupLayout {
  width: number;
  rootWidth: number;
  problems: string[];
}

/**
 * Runs in the dashboard: waits for the popup's window, lets Chrome settle its size, opens More ways to save,
 * then measures the popup and returns its width and a description of each layout problem found.
 */
async function measurePopup(): Promise<PopupLayout | string> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let win: Window | undefined;
  for (let i = 0; i < 80 && !win; i++) {
    const [v] = chrome.extension.getViews({ type: 'popup' });
    if (v?.document.querySelector('.pp-save .pp-grid .btn') && v.document.querySelector('.pp-lib')) win = v;
    else await sleep(125);
  }
  if (!win) return 'the popup did not open';

  // Chrome grows the popup window to fit its content after the first layout; wait until its width holds.
  let last = -1;
  for (let i = 0, same = 0; i < 40 && same < 4; i++) {
    same = win.innerWidth === last ? same + 1 : 0;
    last = win.innerWidth;
    await sleep(100);
  }
  const doc = win.document;
  doc.querySelector<HTMLDetailsElement>('.pp-more')!.open = true;
  await sleep(300);

  const out: string[] = [];
  const tol = 0.5;
  const label = (el: Element) => el.textContent?.trim() ?? '';
  const meets = (a: DOMRect, b: DOMRect) =>
    a.left < b.right - tol && b.left < a.right - tol && a.top < b.bottom - tol && b.top < a.bottom - tol;
  const textRects = (el: Element) => {
    const rects: DOMRect[] = [];
    const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent?.trim()) continue;
      const range = doc.createRange();
      range.selectNodeContents(n);
      rects.push(...range.getClientRects());
    }
    return rects;
  };

  if (doc.documentElement.scrollWidth > win.innerWidth + 1)
    out.push(`popup scrolls sideways (${doc.documentElement.scrollWidth}px > ${win.innerWidth}px)`);

  const logo = doc.querySelector('.pp-logo')!;
  if (new Set(textRects(logo).map((r) => Math.round(r.top))).size > 1) out.push('the header title wraps');

  const grids = [...doc.querySelectorAll('.pp-save .pp-grid')];
  for (const grid of grids) {
    const buttons = [...grid.querySelectorAll<HTMLElement>('.btn')];
    for (const b of buttons) {
      const box = b.getBoundingClientRect();
      if (b.scrollWidth > b.clientWidth + 1) out.push(`"${label(b)}" is wider than its button`);
      for (const r of textRects(b))
        if (
          r.left < box.left - tol ||
          r.right > box.right + tol ||
          r.top < box.top - tol ||
          r.bottom > box.bottom + tol
        )
          out.push(`"${label(b)}" text spills out of its button`);
    }
    for (let i = 0; i < buttons.length; i++)
      for (let j = i + 1; j < buttons.length; j++)
        if (meets(buttons[i].getBoundingClientRect(), buttons[j].getBoundingClientRect()))
          out.push(`"${label(buttons[i])}" overlaps "${label(buttons[j])}"`);
  }
  const main = [...grids[0].querySelectorAll('.btn')].map((b) => Math.round(b.getBoundingClientRect().top));
  if (new Set(main).size !== 1) out.push('the three main save buttons are not on one row');

  const result = {
    width: win.innerWidth,
    rootWidth: doc.querySelector('.v-popup')!.getBoundingClientRect().width,
    problems: out,
  };
  win.close();
  return result;
}

const looks = [
  { theme: 'light', style: 'bold' },
  { theme: 'dark', style: 'minimal' },
];

for (const look of looks) {
  test(`the toolbar save menu opens at full width (${look.style}, ${look.theme})`, async ({ context, dashboard }) => {
    await seedStorage(dashboard, look);
    await openPopup(context, dashboard);

    const layout = await dashboard.evaluate(measurePopup);
    if (typeof layout === 'string') throw new Error(layout);
    expect(layout.problems).toEqual([]);
    expect(layout.width).toBeGreaterThanOrEqual(360);
    expect(layout.rootWidth).toBeGreaterThanOrEqual(360);
  });
}
