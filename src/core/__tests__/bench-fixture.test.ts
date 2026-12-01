/** The hand-run benchmark file (scripts/bench-fixture.mjs) must stay importable as a Tabula Rasa backup. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseImport } from '../io';

describe('benchmark fixture', () => {
  it('parses as a 20,000-tab Tabula Rasa backup', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'tr-bench-')), 'bench.json');
    execFileSync(process.execPath, ['scripts/bench-fixture.mjs', out]);
    const r = parseImport(readFileSync(out, 'utf8'));
    expect(r.groups).toHaveLength(1000);
    expect(r.groups.reduce((n, g) => n + g.tabs.length, 0)).toBe(20000);
  });
});
