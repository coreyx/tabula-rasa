// Extracts t('key', 'English', ...) calls from src/ and merges them into public/_locales/en/messages.json.
// Usage: node scripts/i18n.mjs        (write)
//        node scripts/i18n.mjs --check (exit 1 if the file is out of date)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'public/_locales/en/messages.json');
const walk = (d) =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return f === '__tests__' ? [] : walk(p);
    return /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });

const re = /\bt\(\s*'([A-Za-z0-9_]+)'\s*,\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
// plural(n, 'keyOne', 'one', 'keyMany', 'many'): the count expression must not contain a comma.
const STR = `('(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*")`;
const reP = new RegExp(`\\bplural\\([^,]+,\\s*'([A-Za-z0-9_]+)'\\s*,\\s*${STR}\\s*,\\s*'([A-Za-z0-9_]+)'\\s*,\\s*${STR}`, 'g');
const found = new Map();
const add = (key, raw) => {
  const msg = raw.slice(1, -1).replace(/\\(['"\\])/g, '$1');
  if (found.has(key) && found.get(key) !== msg) {
    console.error(`i18n: key "${key}" has two different English texts:\n  ${found.get(key)}\n  ${msg}`);
    process.exit(1);
  }
  found.set(key, msg);
};
for (const p of walk(join(root, 'src'))) {
  const src = readFileSync(p, 'utf8');
  for (const m of src.matchAll(re)) add(m[1], m[2]);
  for (const m of src.matchAll(reP)) { add(m[1], m[2]); add(m[3], m[4]); }
}
const current = JSON.parse(readFileSync(file, 'utf8'));
const next = {};
// Keep manifest/background keys that are not t() calls.
for (const [k, v] of Object.entries(current)) if (!found.has(k) && /^(ext|action|cmd)/.test(k)) next[k] = v;
for (const k of [...found.keys()].sort()) next[k] = { ...(current[k] ?? {}), message: found.get(k) };
const out = JSON.stringify(next, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (out !== readFileSync(file, 'utf8')) {
    console.error('i18n: public/_locales/en/messages.json is out of date. Run `npm run i18n`.');
    process.exit(1);
  }
  console.log(`i18n: ${found.size} strings up to date.`);
} else {
  writeFileSync(file, out);
  console.log(`i18n: wrote ${Object.keys(next).length} messages.`);
}
