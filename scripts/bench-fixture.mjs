#!/usr/bin/env node
/**
 * Writes the 20,000-tab benchmark library (REQ-26) as a Tabula Rasa JSON backup, for trying performance by hand:
 * Import and export > Choose a file > Replace. Usage: node scripts/bench-fixture.mjs [out.json]
 */
import { writeFileSync } from 'node:fs';

// Same envelope as exportJson in src/core/io/export.ts.
const APP = 'tabula-rasa';
const VERSION = 1;
const out = process.argv[2] ?? 'bench-20k.json';
const folders = [];
for (let f = 0; f < 50; f++) folders.push({ id: 'f' + f, name: 'Folder ' + f, parentId: null, order: f, createdAt: 1 });
const groups = [];
for (let g = 0; g < 1000; g++) {
  const tabs = [];
  for (let t = 0; t < 20; t++) tabs.push({ id: `t${g}_${t}`, url: `https://site${t % 97}.example.com/page/${g}/${t}`, title: `Article ${g}-${t} about topic ${(g * t) % 311}` });
  groups.push({ id: 'g' + g, title: 'Group ' + g, folderId: 'f' + (g % 50), order: g, createdAt: g, updatedAt: g, tagIds: [], tabs });
}
writeFileSync(out, JSON.stringify({ app: APP, version: VERSION, exportedAt: new Date().toISOString(), data: { schemaVersion: 1, folders, tags: [], groups, deletedDefaultTags: [] } }));
console.log(`Wrote ${out}: ${groups.length} groups, ${groups.length * 20} tabs.`);
