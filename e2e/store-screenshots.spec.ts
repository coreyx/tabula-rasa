/**
 * Makes the Chrome Web Store screenshots (docs/store/screenshots, 1280 x 800) from a made-up library in real Chromium.
 * It writes files rather than checking anything, so it only runs when asked:
 *
 *   npm run build && STORE_SCREENSHOTS=1 npx playwright test e2e/store-screenshots.spec.ts
 *
 * Every tab below is invented and uses example.* addresses, so the pictures never show a real library.
 */
import type { BrowserContext, Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';

test.skip(!process.env.STORE_SCREENSHOTS, 'only when making the store screenshots');

const OUT = resolve(import.meta.dirname, '..', 'docs', 'store', 'screenshots');
const SIZE = { width: 1280, height: 800 };
const day = 86_400_000;
const now = Date.now();

type Tab = [title: string, url: string];

/** Folders as [id, name, parent]. */
const FOLDERS: [string, string, string | null][] = [
  ['work', 'Work', null],
  ['reading', 'Reading', null],
  ['home', 'Home projects', null],
  ['travel', 'Travel', null],
  ['design', 'Design', 'work'],
];

/** Groups as [id, title, folder, tabs, extras]. Newest first by `age` in days. */
const GROUPS: { id: string; title: string; folder: string | null; age: number; starred?: boolean; note?: string; tabs: Tab[] }[] = [
  {
    id: 'g1',
    title: 'Quarterly planning',
    folder: 'work',
    age: 0,
    starred: true,
    note: 'Review before Thursday’s meeting.',
    tabs: [
      ['Q3 roadmap draft', 'https://docs.example.com/roadmap-q3'],
      ['Team capacity overview', 'https://sheets.example.com/capacity'],
      ['Customer interview notes', 'https://notes.example.com/interviews'],
      ['Launch checklist', 'https://tasks.example.com/launch'],
      ['Budget forecast', 'https://sheets.example.com/budget'],
    ],
  },
  {
    id: 'g2',
    title: 'Onboarding redesign',
    folder: 'design',
    age: 1,
    tabs: [
      ['Welcome flow prototype', 'https://design.example.com/welcome-flow'],
      ['Accessibility audit results', 'https://reports.example.com/a11y-audit'],
      ['Icon set candidates', 'https://assets.example.com/icons'],
      ['Color palette explorations', 'https://design.example.com/palettes'],
    ],
  },
  {
    id: 'g3',
    title: 'Release notes research',
    folder: 'work',
    age: 3,
    tabs: [
      ['How good changelogs are written', 'https://blog.example.com/good-changelogs'],
      ['Semantic versioning, explained', 'https://guides.example.org/semver'],
      ['Writing for people who skim', 'https://blog.example.net/writing-for-skimmers'],
    ],
  },
  {
    id: 'g8',
    title: 'Hiring pipeline',
    folder: 'work',
    age: 5,
    tabs: [
      ['Senior designer role description', 'https://jobs.example.com/senior-designer'],
      ['Interview scorecard template', 'https://docs.example.com/scorecard'],
      ['Offer letter checklist', 'https://docs.example.org/offer-checklist'],
    ],
  },
  {
    id: 'g9',
    title: 'Sprint retrospective',
    folder: 'work',
    age: 7,
    tabs: [
      ['What went well, what didn’t', 'https://retro.example.com/sprint-41'],
      ['Action items from last time', 'https://tasks.example.net/retro-actions'],
    ],
  },
  {
    id: 'g10',
    title: 'Podcasts to catch up on',
    folder: 'reading',
    age: 5,
    tabs: [
      ['Interview: building in public', 'https://audio.example.com/building-in-public'],
      ['The economics of small software', 'https://audio.example.org/small-software'],
      ['A conversation about craft', 'https://audio.example.net/craft'],
    ],
  },
  {
    id: 'g4',
    title: 'Long reads for the weekend',
    folder: 'reading',
    age: 2,
    starred: true,
    tabs: [
      ['The slow decline of the open web', 'https://essays.example.com/open-web'],
      ['What a city sounds like at night', 'https://magazine.example.org/night-sounds'],
      ['A short history of the spreadsheet', 'https://history.example.net/spreadsheets'],
      ['Why we still draw maps by hand', 'https://magazine.example.org/hand-drawn-maps'],
    ],
  },
  {
    id: 'g5',
    title: 'Garden shed build',
    folder: 'home',
    age: 6,
    tabs: [
      ['Foundation options for a small shed', 'https://diy.example.com/shed-foundations'],
      ['Treated lumber buying guide', 'https://diy.example.org/lumber-guide'],
      ['Roof pitch calculator', 'https://tools.example.net/roof-pitch'],
    ],
  },
  {
    id: 'g6',
    title: 'Lisbon in October',
    folder: 'travel',
    age: 9,
    tabs: [
      ['Neighborhood guide', 'https://travel.example.com/lisbon-neighborhoods'],
      ['Tram routes and timetables', 'https://transit.example.org/lisbon-trams'],
      ['Small hotels near the river', 'https://stays.example.net/lisbon-river'],
    ],
  },
  {
    id: 'g7',
    title: 'Recipes to try',
    folder: null,
    age: 4,
    tabs: [
      ['Slow-roasted tomato pasta', 'https://recipes.example.com/tomato-pasta'],
      ['A better weeknight curry', 'https://recipes.example.org/weeknight-curry'],
    ],
  },
];

/** The library as raw storage keys, the way the extension keeps it. */
function library(): Record<string, unknown> {
  const folders: Record<string, unknown> = {};
  FOLDERS.forEach(([id, name, parentId], i) => (folders[id] = { id, name, parentId, order: i, createdAt: now - 30 * day }));
  const keys: Record<string, unknown> = { core: { version: 1, folders, tags: {}, deletedDefaultTags: [] } };
  GROUPS.forEach((g, i) => {
    const at = now - g.age * day;
    keys['g:' + g.id] = {
      id: g.id,
      title: g.title,
      folderId: g.folder,
      order: i,
      createdAt: at,
      updatedAt: at,
      tagIds: [],
      ...(g.starred ? { starred: true } : {}),
      ...(g.note ? { note: g.note } : {}),
      tabs: g.tabs.map(([title, url], n) => ({ id: `${g.id}t${n}`, url, title })),
    };
  });
  return keys;
}

async function seedLibrary(page: Page, settings: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    async ([data, s]) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ ...data, settings: s });
    },
    [library(), settings] as const,
  );
}

/** Opens an extension page in a window of exactly `viewport` size, with the library seeded. */
async function openPage(context: BrowserContext, extensionId: string, path: string, viewport: { width: number; height: number }, settings: Record<string, unknown>): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize(viewport);
  await page.goto(`chrome-extension://${extensionId}/${path}`);
  await seedLibrary(page, { onboarded: true, showLivePanel: false, ...settings });
  await page.reload();
  return page;
}

function save(name: string, png: Buffer): void {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(resolve(OUT, name), png);
}

/** Centers a small capture (the popup, the side panel) on a plain 1280 x 800 canvas, as the store needs. */
async function onCanvas(context: BrowserContext, capture: Buffer, dark: boolean): Promise<Buffer> {
  const canvas = await context.newPage();
  await canvas.setViewportSize(SIZE);
  const bg = dark ? 'linear-gradient(135deg,#1b2030,#10131c)' : 'linear-gradient(135deg,#eef2f9,#dfe7f4)';
  await canvas.setContent(
    `<body style="margin:0;height:100vh;display:grid;place-items:center;background:${bg}">` +
      `<img style="max-height:720px;border-radius:12px;box-shadow:0 18px 60px rgba(0,0,0,.28)" src="data:image/png;base64,${capture.toString('base64')}"></body>`,
  );
  const png = await canvas.screenshot({ type: 'png' });
  await canvas.close();
  return png;
}

test('the library, light', async ({ context, extensionId }) => {
  const page = await openPage(context, extensionId, 'dashboard.html', SIZE, { theme: 'light' });
  await page.getByRole('navigation', { name: 'Folders' }).getByText('All groups', { exact: true }).click();
  await expect(page.locator('.group-card').first()).toBeVisible();
  save('01-library.png', await page.screenshot({ type: 'png' }));
});

test('the save menu', async ({ context, extensionId }) => {
  const page = await openPage(context, extensionId, 'popup.html', { width: 360, height: 520 }, { theme: 'light', toolbarAction: 'popup' });
  await page.getByRole('searchbox').waitFor();
  save('02-save-menu.png', await onCanvas(context, await page.screenshot({ type: 'png' }), false));
});

test('the side panel', async ({ context, extensionId }) => {
  const page = await openPage(context, extensionId, 'sidepanel.html', { width: 440, height: 720 }, { theme: 'light' });
  await expect(page.locator('.group-card').first()).toBeVisible();
  save('03-side-panel.png', await onCanvas(context, await page.screenshot({ type: 'png' }), false));
});

test('the library, dark', async ({ context, extensionId }) => {
  const page = await openPage(context, extensionId, 'dashboard.html', SIZE, { theme: 'dark' });
  await page.getByRole('navigation', { name: 'Folders' }).getByText('Work', { exact: true }).click();
  await expect(page.locator('.group-card').first()).toBeVisible();
  save('04-dark.png', await page.screenshot({ type: 'png' }));
});
