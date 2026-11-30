/** Line-based importers: pipe text and plain URL lists. */
import { cleanText, makeTab, tempIds, type ImportedGroup, type ImportResult } from './types';

const lines = (input: string) => input.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);

/** Splits a pipe-text line on the FIRST " | " only, so titles may contain " | ". Bare URLs are accepted. */
export function splitPipeLine(line: string): { url: string; title: string } {
  const i = line.indexOf(' | ');
  if (i < 0) return { url: line.trim(), title: '' };
  return { url: line.slice(0, i).trim(), title: line.slice(i + 3) };
}

/** OneTab-style text export: `URL | Title` per line, a blank line between groups. */
export function parsePipeText(input: string): ImportResult {
  const id = tempIds('g');
  const groups: ImportedGroup[] = [];
  let skipped = 0;
  let cur: ImportedGroup | null = null;
  for (const raw of lines(input)) {
    if (!raw.trim()) {
      cur = null;
      continue;
    }
    const { url, title } = splitPipeLine(raw);
    const tab = makeTab(url, cleanText(title));
    if (!tab) {
      skipped++;
      continue;
    }
    if (!cur) {
      cur = { id: id(), title: '', folderId: null, tabs: [], tagIds: [] };
      groups.push(cur);
    }
    cur.tabs.push(tab);
  }
  return { format: 'pipe', groups, folders: [], tags: [], skipped };
}

/** Plain list of URLs, one per line, imported as one group. Blank lines are ignored, anything else invalid is skipped. */
export function parseUrlList(input: string): ImportResult {
  const group: ImportedGroup = { id: 'g1', title: '', folderId: null, tabs: [], tagIds: [] };
  let skipped = 0;
  for (const raw of lines(input)) {
    if (!raw.trim()) continue;
    const tab = makeTab(raw.trim(), '');
    if (tab) group.tabs.push(tab);
    else skipped++;
  }
  return { format: 'urls', groups: group.tabs.length ? [group] : [], folders: [], tags: [], skipped };
}

/** Heuristic for text input: 'pipe' if any line has a title or URLs come in blank-line separated blocks. */
export function detectTextFormat(input: string): 'pipe' | 'urls' | null {
  let urlLines = 0;
  let titled = 0;
  let blocks = 0;
  let inBlock = false;
  for (const raw of lines(input)) {
    if (!raw.trim()) {
      inBlock = false;
      continue;
    }
    const { url, title } = splitPipeLine(raw);
    if (!makeTab(url, '')) continue;
    urlLines++;
    if (title.trim()) titled++;
    if (!inBlock) {
      blocks++;
      inBlock = true;
    }
  }
  if (!urlLines) return null;
  return titled || blocks > 1 ? 'pipe' : 'urls';
}
