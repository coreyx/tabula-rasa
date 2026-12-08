#!/usr/bin/env node
// Renders the Chrome Web Store promo tiles into docs/store/promo/. Run it after changing the icon or the brand colours.
// The mark repeats the geometry in make-icons.mjs, drawn as vectors so it stays sharp at tile sizes.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'store', 'promo');

const BLUE = '#2f5bff';
const DARK = '#0b1a66';
const INK = '#111111';
/** The first line of the store description, so the tiles and the listing say the same thing. */
const TAGLINE = 'Close your tabs without losing them.';

/** The extension's "T" icon at any size. Fractions of the 128 px grid match make-icons.mjs. */
const mark = (size) => `
  <svg width="${size}" height="${size}" viewBox="0 0 128 128" shape-rendering="crispEdges">
    <rect width="128" height="128" fill="${DARK}"/>
    <rect x="8" y="8" width="112" height="112" fill="${BLUE}"/>
    <path d="M31 31H107V54H82V107H56V54H31Z" fill="${DARK}"/>
    <path d="M26 26H102V49H77V102H51V49H26Z" fill="#fff"/>
  </svg>`;

/** A simplified saved group, in the app's square-cornered, hard-shadow style. */
const card = (title, count, rows, style) => `
  <div class="card" style="${style}">
    <div class="head"><b>${title}</b><span>${count} tabs</span><em>RESTORE</em></div>
    ${rows.map((w) => `<div class="row"><i></i><u style="width:${w}px"></u></div>`).join('')}
  </div>`;

const page = (width, height, css, body) => `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${BLUE}; color: #fff;
    font-family: 'Segoe UI', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
  .mark { display: inline-block; line-height: 0; box-shadow: var(--drop) var(--drop) 0 ${INK}; outline: var(--line) solid ${INK}; }
  h1 { font-weight: 900; text-transform: uppercase; letter-spacing: 0.08em; white-space: nowrap; }
  p { font-weight: 600; }
  ${css}</style>${body}`;

const small = page(
  440,
  280,
  `body { --drop: 6px; --line: 3px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
   h1 { font-size: 36px; margin-top: 28px; text-shadow: 3px 3px 0 ${INK}; }
   p { font-size: 19px; margin-top: 8px; }`,
  `<div class="mark">${mark(96)}</div><h1>Tabula Rasa</h1><p>${TAGLINE}</p>`,
);

const marquee = page(
  1400,
  560,
  `body { --drop: 9px; --line: 4px; position: relative; }
   .text { position: absolute; left: 96px; top: 108px; }
   h1 { font-size: 70px; margin-top: 44px; text-shadow: 5px 5px 0 ${INK}; }
   p { font-size: 33px; margin-top: 14px; }
   .card { position: absolute; width: 470px; background: #fff; color: ${INK}; border: 4px solid ${INK}; box-shadow: 10px 10px 0 ${INK}; }
   .head { display: flex; align-items: center; gap: 14px; padding: 18px 20px; border-bottom: 2px solid #c9c9c1; }
   .head b { font-size: 24px; font-weight: 800; }
   .head span { font-size: 16px; color: #4a4a46; }
   .head em { margin-left: auto; font: 800 14px 'Segoe UI', sans-serif; letter-spacing: 0.08em; background: ${BLUE}; color: #fff;
     border: 3px solid ${INK}; padding: 6px 12px; }
   .row { display: flex; align-items: center; gap: 14px; padding: 13px 22px; }
   .row i { width: 20px; height: 20px; border: 3px solid ${INK}; flex: none; }
   .row u { height: 12px; background: #c9c9c1; }`,
  `<div class="text"><div class="mark">${mark(144)}</div><h1>Tabula Rasa</h1><p>${TAGLINE}</p></div>
   ${card('Weekend reading', 4, [280, 340, 230], 'left:790px; top:50px')}
   ${card('Trip planning', 6, [320, 250, 300], 'left:850px; top:308px')}`,
);

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  for (const [name, width, height, html] of [
    ['small-440x280.png', 440, 280, small],
    ['marquee-1400x560.png', 1400, 560, marquee],
  ]) {
    const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await tab.setContent(html);
    await tab.screenshot({ path: join(outDir, name) });
    await tab.close();
    console.log(`wrote ${name}`);
  }
} finally {
  await browser.close();
}
