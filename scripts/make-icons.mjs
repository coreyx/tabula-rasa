#!/usr/bin/env node
// Generates public/icons/icon{16,32,48,128}.png with pure Node (zlib + a small PNG encoder).
// Design: blue #2f5bff square, darker border, white bold "T" with a hard offset shadow (neo-brutalist).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');

const BLUE = [0x2f, 0x5b, 0xff, 255];
const DARK = [0x0b, 0x1a, 0x66, 255];
const WHITE = [255, 255, 255, 255];

// ---------- PNG encoder ----------
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Encodes RGBA pixels (Uint8Array of size*size*4) as a PNG. */
export function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Drawing ----------
function drawIcon(size) {
  const px = new Uint8Array(size * size * 4);
  const fill = (x0, y0, x1, y1, color) => {
    for (let y = Math.max(0, y0); y < Math.min(size, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(size, x1); x++) px.set(color, (y * size + x) * 4);
  };
  const p = (f) => Math.round(f * size);
  const border = Math.max(1, Math.round(size / 16)); // 1px at 16, 2px at 32, 3px at 48, 8px at 128
  const shadow = Math.max(1, Math.round(size / 24));

  fill(0, 0, size, size, DARK);
  fill(border, border, size - border, size - border, BLUE);

  // The "T": a top bar and a stem, with a hard shadow down-right.
  const bar = [p(0.2), p(0.2), p(0.8), p(0.2) + Math.max(2, p(0.18))];
  const stemW = Math.max(2, p(0.2));
  const stemX = Math.round((size - stemW) / 2);
  const stem = [stemX, bar[1], stemX + stemW, p(0.8)];
  for (const [x0, y0, x1, y1] of [bar, stem]) fill(x0 + shadow, y0 + shadow, x1 + shadow, y1 + shadow, DARK);
  for (const [x0, y0, x1, y1] of [bar, stem]) fill(x0, y0, x1, y1, WHITE);
  return px;
}

mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const file = join(outDir, `icon${size}.png`);
  writeFileSync(file, encodePng(size, size, drawIcon(size)));
  console.log(`wrote ${file}`);
}
