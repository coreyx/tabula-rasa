#!/usr/bin/env node
// Renders the Chrome Web Store promo tiles into docs/store/promo/ and the GitHub images into docs/images/. Run it after
// changing the icon, the brand colours or the dark store screenshot, which the GitHub hero is built on.
// The mark repeats the geometry in make-icons.mjs, drawn as vectors so it stays sharp at tile sizes.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const docs = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs');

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

/** The app's dark theme colours (theme.css), for the GitHub images. */
const NIGHT = '#0e0e10';
const PAPER = '#f4f4f0';
const NIGHT_BLUE = '#5b7cff';

/** Icon and wordmark side by side: the lockup used on its own and over the screenshot. */
const lockup = `<div class="lockup"><div class="mark">${mark(112)}</div><div><h1>Tabula Rasa</h1><p>${TAGLINE}</p></div></div>`;
const lockupCss = `body { --drop: 7px; --line: 3px; background: ${NIGHT}; color: ${PAPER}; }
  .lockup { display: flex; align-items: center; gap: 36px; }
  h1 { font-size: 54px; line-height: 1.1; text-shadow: 4px 4px 0 ${NIGHT_BLUE}; }
  p { font-size: 25px; margin-top: 8px; }`;

const logo = page(960, 240, `${lockupCss} body { display: flex; align-items: center; justify-content: center; }`, lockup);

const shot = readFileSync(join(docs, 'store', 'screenshots', '04-dark.png')).toString('base64');
/** 1280 x 640 is GitHub's recommended social preview size, so one image serves it and the README. */
const hero = page(
  1280,
  640,
  `${lockupCss}
   body { position: relative; }
   img { display: block; width: 1280px; }
   .shade { position: absolute; inset: 0; background: linear-gradient(to bottom, rgba(14,14,16,0) 38%, rgba(14,14,16,0.88) 100%); }
   .panel { position: absolute; left: 44px; bottom: 44px; padding: 30px 42px 30px 32px; background: ${NIGHT};
     border: 3px solid ${PAPER}; box-shadow: 10px 10px 0 ${NIGHT_BLUE}; }`,
  `<img src="data:image/png;base64,${shot}" alt=""><div class="shade"></div><div class="panel">${lockup}</div>`,
);

const browser = await chromium.launch();
try {
  for (const [name, width, height, html] of [
    ['store/promo/small-440x280.png', 440, 280, small],
    ['store/promo/marquee-1400x560.png', 1400, 560, marquee],
    ['images/lockup-dark.png', 960, 240, logo],
    ['images/hero-dark.png', 1280, 640, hero],
  ]) {
    const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await tab.setContent(html);
    await tab.screenshot({ path: join(docs, name) });
    await tab.close();
    console.log(`wrote ${name}`);
  }
} finally {
  await browser.close();
}
