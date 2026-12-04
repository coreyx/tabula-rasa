import { describe, expect, it } from 'vitest';
import { MAX_GROUP_IDS, MAX_OPS, MAX_REQUEST_BYTES, TOOL_NAMES } from '../protocol';
import { checkToolRequest, operationSchema, pageSize, toolInputSchemas, toolResultSchemas, type Operation } from '../schemas';

/** One valid example of every batch operation, using both real ids and temporary references. */
const VALID_OPS: Operation[] = [
  { op: 'createFolder', ref: 'research', name: 'Research' },
  { op: 'createFolder', ref: 'papers', name: 'Papers', parentId: { ref: 'research' }, index: 0, color: '#ff0000' },
  { op: 'renameFolder', folderId: 'f1', name: 'Reading' },
  { op: 'setFolderColor', folderId: 'f1', color: null },
  { op: 'setFolderColor', folderId: { ref: 'papers' }, color: 'blue' },
  { op: 'moveFolder', folderId: 'f1', parentId: null, index: 2 },
  { op: 'deleteFolder', folderId: 'f1', mode: 'keep' },
  { op: 'createGroup', ref: 'g', title: 'Docs', folderId: { ref: 'papers' }, tabs: [{ url: 'https://example.com', title: 'Example' }] },
  { op: 'renameGroup', groupId: 'g1', title: 'New' },
  { op: 'setGroupNote', groupId: 'g1', note: '' },
  { op: 'setGroupFlags', groupIds: ['g1', { ref: 'g' }], starred: true },
  { op: 'setGroupFlags', groupIds: ['g1'], locked: true },
  { op: 'setGroupTags', groupId: 'g1', tagIds: ['tag-work', { ref: 't' }] },
  { op: 'moveGroups', groupIds: ['g1', 'g2', 'g3'], folderId: { ref: 'papers' } },
  { op: 'moveGroups', groupIds: ['g1'], folderId: null, index: 0 },
  { op: 'mergeGroups', targetId: 'g1', sourceIds: ['g2'] },
  { op: 'deleteGroups', groupIds: ['g1'] },
  { op: 'moveTabs', tabIds: ['t1'], groupId: 'g2', index: 1 },
  { op: 'newGroupFromTabs', ref: 'n', tabIds: ['t1', 't2'], title: 'Picked', folderId: null },
  { op: 'updateTab', tabId: 't1', title: 'Renamed' },
  { op: 'updateTab', tabId: 't1', starred: false },
  { op: 'deleteTabs', tabIds: ['t1'] },
  { op: 'createTag', ref: 't', name: 'Later', color: '#123456' },
  { op: 'updateTag', tagId: 'tag-work', color: '#000000' },
  { op: 'deleteTag', tagId: { ref: 't' } },
];

/** Operations that must be refused, with the reason in the test name. */
const INVALID_OPS: [string, unknown][] = [
  ['an unknown operation', { op: 'runScript', code: 'x' }],
  ['no op at all', { name: 'x' }],
  ['a missing required field', { op: 'renameFolder', folderId: 'f1' }],
  ['a wrong type', { op: 'renameGroup', groupId: 1, title: 'x' }],
  ['an extra field', { op: 'deleteGroups', groupIds: ['g1'], force: true }],
  ['unlocking a group', { op: 'setGroupFlags', groupIds: ['g1'], locked: false }],
  ['setting no flag', { op: 'setGroupFlags', groupIds: ['g1'] }],
  ['an empty id list', { op: 'deleteGroups', groupIds: [] }],
  ['a group with no tabs', { op: 'createGroup', title: 'x', tabs: [] }],
  ['editing a tab URL', { op: 'updateTab', tabId: 't1', url: 'https://evil.example' }],
  ['a tab update with nothing to change', { op: 'updateTab', tabId: 't1' }],
  ['a tag update with nothing to change', { op: 'updateTag', tagId: 'x' }],
  ['a negative index', { op: 'moveTabs', tabIds: ['t1'], groupId: 'g1', index: -1 }],
  ['a fractional index', { op: 'moveFolder', folderId: 'f1', parentId: null, index: 1.5 }],
  ['an empty ref', { op: 'renameFolder', folderId: { ref: '' }, name: 'x' }],
  ['a ref object with extra keys', { op: 'renameFolder', folderId: { ref: 'a', id: 'b' }, name: 'x' }],
  ['a bad delete mode', { op: 'deleteFolder', folderId: 'f1', mode: 'purge' }],
  ['a temporary ref standing in for a tab id', { op: 'deleteTabs', tabIds: [{ ref: 'x' }] }],
];

describe('batch operation schemas', () => {
  it.each(VALID_OPS.map((op, i) => [`${i}: ${op.op}`, op]))('accepts %s', (_name, op) => {
    expect(operationSchema.safeParse(op).success).toBe(true);
  });

  it('covers every operation', () => {
    expect(new Set(VALID_OPS.map((o) => o.op)).size).toBe(20);
  });

  it.each(INVALID_OPS)('rejects %s', (_name, op) => {
    expect(operationSchema.safeParse(op).success).toBe(false);
  });
});

describe('checkToolRequest (AC 9.3)', () => {
  it('accepts a valid call to every tool', () => {
    const params: Record<string, unknown> = {
      library_overview: {},
      list_groups: { folderId: null, includeSubfolders: true, limit: 50, cursor: 'abc' },
      get_groups: { groupIds: ['g1'] },
      search_library: { query: '#Work github' },
      list_open_tabs: undefined,
      list_changes: { limit: 10 },
      apply_changes: { summary: 'Tidy up', ops: VALID_OPS, dryRun: true, expectRevision: 'b.1' },
      save_open_tabs: { summary: 'Save', tabIds: [1, 2], target: { newGroup: { title: 'x', folderId: null } }, close: false },
      undo_last_change: { changeId: 'c1' },
      restore_before_change: { changeId: 'c1' },
    };
    for (const tool of TOOL_NAMES) {
      const r = checkToolRequest(tool, params[tool]);
      expect(r.ok, tool).toBe(true);
    }
    expect(checkToolRequest('save_open_tabs', { summary: 'x', tabIds: [1], target: { groupId: 'g1' } }).ok).toBe(true);
  });

  it('refuses an unknown tool as invalid', () => {
    const r = checkToolRequest('eval', {});
    expect(r).toEqual({ ok: false, error: expect.objectContaining({ code: 'invalid', detail: { path: ['tool'] } }) });
    expect(checkToolRequest('constructor', {}).ok).toBe(false);
  });

  it('refuses wrong types as invalid and names the path', () => {
    const r = checkToolRequest('get_groups', { groupIds: 'g1' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('invalid');
    expect(r.error.detail).toEqual({ path: ['groupIds'] });
    expect(r.error.message).toMatch(/^groupIds: /);
  });

  it('refuses unknown parameters', () => {
    const r = checkToolRequest('library_overview', { everything: true });
    expect(r.ok).toBe(false);
  });

  it('names the 1-based operation inside a batch', () => {
    const ops = [...VALID_OPS.slice(0, 4), { op: 'renameGroup', groupId: 'g1', title: 7 }];
    const r = checkToolRequest('apply_changes', { summary: 'x', ops });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('invalid');
    expect(r.error.detail).toEqual({ path: ['ops', 4, 'title'], operation: 5 });
    expect(r.error.message).toMatch(/^Operation 5: ops\.4\.title: /);
  });

  it('refuses a blank summary', () => {
    expect(checkToolRequest('apply_changes', { summary: '   ', ops: VALID_OPS.slice(0, 1) }).ok).toBe(false);
  });

  it('refuses more operations or group ids than the limits as too-large', () => {
    const ops = Array.from({ length: MAX_OPS + 1 }, () => ({ op: 'deleteTag', tagId: 'x' }));
    const r = checkToolRequest('apply_changes', { summary: 'x', ops });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'too-large', detail: { path: ['ops'], limit: MAX_OPS } });
    const ids = Array.from({ length: MAX_GROUP_IDS + 1 }, (_, i) => 'g' + i);
    const g = checkToolRequest('get_groups', { groupIds: ids });
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.error).toMatchObject({ code: 'too-large', detail: { limit: MAX_GROUP_IDS } });
  });

  it('refuses an oversized request as too-large before parsing it', () => {
    const big = checkToolRequest('apply_changes', { summary: 'x', ops: [{ op: 'setGroupNote', groupId: 'g', note: 'x'.repeat(MAX_REQUEST_BYTES) }] });
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.error.code).toBe('too-large');
  });

  it('refuses a page size over the limit', () => {
    expect(checkToolRequest('list_groups', { limit: 501 }).ok).toBe(false);
    expect(checkToolRequest('list_groups', { limit: 0 }).ok).toBe(false);
    expect(pageSize(undefined)).toBe(100);
    expect(pageSize(7)).toBe(7);
  });
});

describe('tool schema tables', () => {
  it('has an input and a result schema for every tool', () => {
    expect(Object.keys(toolInputSchemas).sort()).toEqual([...TOOL_NAMES].sort());
    expect(Object.keys(toolResultSchemas).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it('accepts a typical apply_changes result', () => {
    const r = toolResultSchemas.apply_changes.safeParse({
      changeId: 'c1',
      dryRun: false,
      counts: { foldersCreated: 2, groupsMoved: 3 },
      created: { research: 'abc', papers: 'def' },
      skipped: [{ op: 2, id: 'g9', reason: 'locked' }],
      revision: 'boot.4',
    });
    expect(r.success).toBe(true);
    expect(toolResultSchemas.apply_changes.safeParse({ changeId: null, dryRun: true, counts: { nope: 1 }, created: {}, skipped: [], revision: 'r' }).success).toBe(false);
  });
});
