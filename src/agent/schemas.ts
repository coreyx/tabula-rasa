/**
 * Input and result schemas for every agent tool, and the batch operations `apply_changes` accepts. The extension
 * checks each request against these before doing anything (REQ-9.0.4), and the MCP server builds its tool input
 * and output schemas from the same definitions, so agents that write code against the tools get exact types.
 */
import { z } from 'zod';
import { agentError, checkRequestSize, DEFAULT_PAGE_SIZE, isToolName, MAX_GROUP_IDS, MAX_OPS, MAX_PAGE_SIZE, type ErrorBody, type ToolName } from './protocol';

// ---------- Building blocks ----------

const id = z.string().min(1).max(64);
/** A temporary name for something a batch creates, so later operations in the same batch can point at it. */
const ref = z.string().min(1).max(64);
/** A real id, or `{ ref }` naming something created earlier in the same batch (REQ-4.0.4). */
export const idOrRef = z.union([id, z.strictObject({ ref })]);
export type IdOrRef = z.infer<typeof idOrRef>;
const index = z.number().int().min(0);
const name = z.string().max(500);
const color = z.string().min(1).max(32);
const summary = z.string().trim().min(1).max(200);
const limit = (max: number) => z.number().int().min(1).max(max);
const flag = z.boolean().optional();

// ---------- Batch operations ----------

const newTab = z.strictObject({ url: z.string().min(1).max(8192), title: z.string().max(1000) });

/** One operation per existing library op; the comments name the op in src/core/ops.ts it maps to. */
export const operationSchema = z.discriminatedUnion('op', [
  // createFolder
  z.strictObject({ op: z.literal('createFolder'), ref: ref.optional(), name, parentId: idOrRef.nullable().optional(), index: index.optional(), color: color.optional() }),
  // renameFolder
  z.strictObject({ op: z.literal('renameFolder'), folderId: idOrRef, name }),
  // setFolderColor; null removes the colour
  z.strictObject({ op: z.literal('setFolderColor'), folderId: idOrRef, color: color.nullable() }),
  // moveFolder; null moves to the top level
  z.strictObject({ op: z.literal('moveFolder'), folderId: idOrRef, parentId: idOrRef.nullable(), index: index.optional() }),
  // deleteFolder; 'keep' moves its groups to Unfiled, 'delete' deletes them (locked groups survive)
  z.strictObject({ op: z.literal('deleteFolder'), folderId: idOrRef, mode: z.enum(['keep', 'delete']) }),
  // createGroup
  z.strictObject({
    op: z.literal('createGroup'),
    ref: ref.optional(),
    title: name,
    folderId: idOrRef.nullable().optional(),
    index: index.optional(),
    tabs: z.array(newTab).min(1).max(5000),
  }),
  // renameGroup
  z.strictObject({ op: z.literal('renameGroup'), groupId: idOrRef, title: name }),
  // setGroupNote
  z.strictObject({ op: z.literal('setGroupNote'), groupId: idOrRef, note: z.string().max(10_000) }),
  // setGroupFlag. Agents may lock a group but never unlock one (REQ-4.0.7), so `locked` only takes true.
  z
    .strictObject({
      op: z.literal('setGroupFlags'),
      groupIds: z.array(idOrRef).min(1).max(MAX_OPS),
      starred: flag,
      collapsed: flag,
      locked: z.literal(true).optional(),
    })
    .refine((o) => o.starred !== undefined || o.collapsed !== undefined || o.locked !== undefined, {
      message: 'Give at least one of starred, collapsed or locked',
    }),
  // setGroupTags
  z.strictObject({ op: z.literal('setGroupTags'), groupId: idOrRef, tagIds: z.array(idOrRef).max(100) }),
  // moveGroups; null moves to Unfiled
  z.strictObject({ op: z.literal('moveGroups'), groupIds: z.array(idOrRef).min(1).max(MAX_OPS), folderId: idOrRef.nullable(), index: index.optional() }),
  // mergeGroups
  z.strictObject({ op: z.literal('mergeGroups'), targetId: idOrRef, sourceIds: z.array(idOrRef).min(1).max(MAX_OPS) }),
  // deleteGroups, without force
  z.strictObject({ op: z.literal('deleteGroups'), groupIds: z.array(idOrRef).min(1).max(MAX_OPS) }),
  // moveTabs
  z.strictObject({ op: z.literal('moveTabs'), tabIds: z.array(id).min(1).max(5000), groupId: idOrRef, index: index.optional() }),
  // createGroupFromTabs
  z.strictObject({
    op: z.literal('newGroupFromTabs'),
    ref: ref.optional(),
    tabIds: z.array(id).min(1).max(5000),
    title: name.optional(),
    folderId: idOrRef.nullable().optional(),
    index: index.optional(),
  }),
  // updateTab. Changing a saved tab's URL is left to the user.
  z
    .strictObject({ op: z.literal('updateTab'), tabId: id, title: z.string().max(1000).optional(), starred: flag })
    .refine((o) => o.title !== undefined || o.starred !== undefined, { message: 'Give title or starred' }),
  // deleteTabs, without force
  z.strictObject({ op: z.literal('deleteTabs'), tabIds: z.array(id).min(1).max(5000) }),
  // createTag
  z.strictObject({ op: z.literal('createTag'), ref: ref.optional(), name, color }),
  // updateTag
  z
    .strictObject({ op: z.literal('updateTag'), tagId: idOrRef, name: name.optional(), color: color.optional() })
    .refine((o) => o.name !== undefined || o.color !== undefined, { message: 'Give name or color' }),
  // deleteTag
  z.strictObject({ op: z.literal('deleteTag'), tagId: idOrRef }),
]);
export type Operation = z.infer<typeof operationSchema>;
export type OperationName = Operation['op'];

// ---------- Tool inputs ----------

const empty = z.strictObject({});
const cursor = z.string().min(1).max(200);

export const toolInputSchemas = {
  library_overview: empty,
  list_groups: z.strictObject({
    folderId: id.nullable().optional(),
    includeSubfolders: z.boolean().optional(),
    limit: limit(MAX_PAGE_SIZE).optional(),
    cursor: cursor.optional(),
  }),
  get_groups: z.strictObject({ groupIds: z.array(id).min(1).max(MAX_GROUP_IDS) }),
  search_library: z.strictObject({ query: z.string().trim().min(1).max(1000), limit: limit(MAX_PAGE_SIZE).optional(), cursor: cursor.optional() }),
  list_open_tabs: empty,
  list_changes: z.strictObject({ limit: limit(200).optional() }),
  apply_changes: z.strictObject({
    summary,
    ops: z.array(operationSchema).min(1).max(MAX_OPS),
    dryRun: z.boolean().optional(),
    expectRevision: z.string().min(1).max(100).optional(),
  }),
  save_open_tabs: z.strictObject({
    summary,
    tabIds: z.array(z.number().int().min(0)).min(1).max(MAX_OPS),
    target: z.union([
      z.strictObject({ groupId: id }),
      z.strictObject({ newGroup: z.strictObject({ title: name.optional(), folderId: id.nullable().optional() }) }),
    ]),
    close: z.boolean().optional(),
  }),
  undo_last_change: z.strictObject({ changeId: id }),
  restore_before_change: z.strictObject({ changeId: id }),
} satisfies Record<ToolName, z.ZodType>;

/** The checked parameters of each tool. */
export type ToolInput<T extends ToolName> = z.infer<(typeof toolInputSchemas)[T]>;

// ---------- Results ----------

const revision = z.string();
const nativeGroup = z.strictObject({ title: z.string(), color: z.string() });

export const folderSummarySchema = z.strictObject({
  id,
  name: z.string(),
  parentId: id.nullable(),
  depth: z.number().int(),
  color: z.string().optional(),
  /** Groups and tabs directly in this folder and in its sub-folders. */
  groups: z.number().int(),
  tabs: z.number().int(),
});
export const tagSummarySchema = z.strictObject({ id, name: z.string(), color: z.string() });
const counts = z.strictObject({ groups: z.number().int(), tabs: z.number().int() });

export const overviewResultSchema = z.strictObject({
  folders: z.array(folderSummarySchema),
  tags: z.array(tagSummarySchema),
  unfiled: counts,
  totals: z.strictObject({ folders: z.number().int(), groups: z.number().int(), tabs: z.number().int() }),
  revision,
});

export const groupSummarySchema = z.strictObject({
  id,
  title: z.string(),
  folderId: id.nullable(),
  tagIds: z.array(id),
  starred: z.boolean(),
  locked: z.boolean(),
  tabCount: z.number().int(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** Up to five tabs, so an agent can tell groups apart without reading every tab. */
  sample: z.array(z.strictObject({ title: z.string(), domain: z.string() })),
});
export const listGroupsResultSchema = z.strictObject({ groups: z.array(groupSummarySchema), nextCursor: z.string().nullable(), revision });

export const savedTabSchema = z.strictObject({ id, title: z.string(), url: z.string(), starred: z.boolean(), pinned: z.boolean() });
export const fullGroupSchema = z.strictObject({
  id,
  title: z.string(),
  folderId: id.nullable(),
  tagIds: z.array(id),
  starred: z.boolean(),
  locked: z.boolean(),
  note: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  tabs: z.array(savedTabSchema),
});
export const getGroupsResultSchema = z.strictObject({ groups: z.array(fullGroupSchema), missing: z.array(z.string()), revision });

export const searchResultSchema = z.strictObject({
  groups: z.array(groupSummarySchema.extend({ matchingTabIds: z.array(id) })),
  total: z.number().int(),
  nextCursor: z.string().nullable(),
  revision,
});

export const openTabSchema = z.strictObject({
  tabId: z.number().int(),
  windowId: z.number().int(),
  title: z.string(),
  url: z.string(),
  pinned: z.boolean(),
  active: z.boolean(),
  nativeGroup: nativeGroup.optional(),
});
export const openTabsResultSchema = z.strictObject({
  windows: z.array(z.strictObject({ windowId: z.number().int(), focused: z.boolean(), tabs: z.array(openTabSchema) })),
});

export const COUNT_KEYS = [
  'foldersCreated',
  'foldersRenamed',
  'foldersMoved',
  'foldersDeleted',
  'groupsCreated',
  'groupsRenamed',
  'groupsMoved',
  'groupsMerged',
  'groupsDeleted',
  'tabsMoved',
  'tabsDeleted',
  'tabsSaved',
  'tagsChanged',
] as const;
export type CountKey = (typeof COUNT_KEYS)[number];
/** What a change did, by kind. Only kinds that happened are present. */
export const changeCountsSchema = z.partialRecord(z.enum(COUNT_KEYS), z.number().int());
export type ChangeCounts = z.infer<typeof changeCountsSchema>;

export const agentLogEntrySchema = z.strictObject({
  id,
  at: z.number(),
  client: z.strictObject({ name: z.string(), version: z.string().optional() }),
  tool: z.string(),
  summary: z.string(),
  result: z.enum(['applied', 'dry-run', 'refused', 'rolled-back', 'failed']),
  code: z.string().optional(),
  counts: changeCountsSchema.optional(),
  snapshotTs: z.number().optional(),
});
/** One entry in the agent activity log (REQ-8). */
export type AgentLogEntry = z.infer<typeof agentLogEntrySchema>;
export const listChangesResultSchema = z.strictObject({ changes: z.array(agentLogEntrySchema) });

/** Something a batch left alone instead of failing, such as a locked group it was asked to delete (REQ-4.0.7). */
export const skippedSchema = z.strictObject({ op: z.number().int(), id: z.string(), reason: z.enum(['locked', 'unchanged']) });
export type Skipped = z.infer<typeof skippedSchema>;

export const applyChangesResultSchema = z.strictObject({
  /** Null for a dry run, which changes nothing. */
  changeId: id.nullable(),
  dryRun: z.boolean(),
  counts: changeCountsSchema,
  /** The real id each temporary reference got. */
  created: z.record(z.string(), id),
  skipped: z.array(skippedSchema),
  revision,
});

export const saveOpenTabsResultSchema = z.strictObject({
  changeId: id,
  groupId: id,
  saved: z.number().int(),
  skipped: z.array(z.strictObject({ tabId: z.number().int(), reason: z.enum(['closed', 'not-saveable', 'duplicate']) })),
  revision,
});
export const undoResultSchema = z.strictObject({ changeId: id, revision });
export const restoreResultSchema = z.strictObject({ changeId: id, restoredFrom: id, revision });

export const toolResultSchemas = {
  library_overview: overviewResultSchema,
  list_groups: listGroupsResultSchema,
  get_groups: getGroupsResultSchema,
  search_library: searchResultSchema,
  list_open_tabs: openTabsResultSchema,
  list_changes: listChangesResultSchema,
  apply_changes: applyChangesResultSchema,
  save_open_tabs: saveOpenTabsResultSchema,
  undo_last_change: undoResultSchema,
  restore_before_change: restoreResultSchema,
} satisfies Record<ToolName, z.ZodType>;

/** The result each tool returns. */
export type ToolResult<T extends ToolName> = z.infer<(typeof toolResultSchemas)[T]>;

// ---------- Checking a request ----------

/** A request that passed every check, typed by its tool. */
export type CheckedRequest = { [T in ToolName]: { tool: T; params: ToolInput<T> } }[ToolName];

/**
 * Checks a tool call before the extension acts on it: the tool must be one of the fixed set, the parameters must
 * fit the size limit and match the tool's schema exactly. Failures return `invalid` or `too-large` with the path
 * of the first problem, and 1-based operation number when it is inside a batch (REQ-9.0.4, AC 9.3).
 */
export function checkToolRequest(tool: unknown, params: unknown): { ok: true; request: CheckedRequest } | { ok: false; error: ErrorBody } {
  if (!isToolName(tool)) {
    return { ok: false, error: agentError('invalid', 'Unknown tool. Use one of the tools this server lists.', { path: ['tool'] }) };
  }
  const tooBig = checkRequestSize(params);
  if (tooBig) return { ok: false, error: tooBig };
  const parsed = toolInputSchemas[tool].safeParse(params ?? {});
  if (parsed.success) return { ok: true, request: { tool, params: parsed.data } as CheckedRequest };
  return { ok: false, error: issueToError(parsed.error.issues[0]) };
}

/** Turns the first schema problem into an error body. A list over its size limit is `too-large`; the rest are `invalid`. */
function issueToError(issue: z.core.$ZodIssue): ErrorBody {
  const path = issue.path.map((p) => (typeof p === 'symbol' ? String(p) : p));
  const where = path.length ? path.join('.') : 'the parameters';
  const detail: { path: (string | number)[]; operation?: number } = { path };
  if (path[0] === 'ops' && typeof path[1] === 'number') detail.operation = path[1] + 1;
  const prefix = detail.operation ? `Operation ${detail.operation}: ` : '';
  if (issue.code === 'too_big' && issue.origin === 'array') {
    return agentError('too-large', `${prefix}${where} has more items than the limit of ${String(issue.maximum)}. Split it into smaller requests.`, {
      ...detail,
      limit: Number(issue.maximum),
    });
  }
  return agentError('invalid', `${prefix}${where}: ${issue.message}`, detail);
}

/** Page size for a list call: the agent's choice, or the default. */
export function pageSize(requested: number | undefined): number {
  return requested ?? DEFAULT_PAGE_SIZE;
}
