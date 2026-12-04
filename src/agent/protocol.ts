/**
 * The wire protocol shared by the extension and the connector. The same messages travel over Chrome native
 * messaging (host <-> extension) and over the local pipe as JSON lines (serve <-> host). Every side parses what
 * it receives with these schemas and trusts nothing else (REQ-9.0.4).
 */
import { z } from 'zod';

/**
 * The name the connector registers with Chrome as a native messaging host. Chrome allows lowercase letters, digits,
 * underscores and dots; the installer writes the host manifest under this name.
 */
export const NATIVE_HOST_NAME = 'tabula_rasa.agent';

/** Protocol version. Raise it whenever a message shape changes incompatibly; both sides compare it on connect. */
export const PROTOCOL = 1;

/** Largest request the extension accepts, measured as UTF-8 JSON. */
export const MAX_REQUEST_BYTES = 512 * 1024;
/** Most operations in one `apply_changes` batch. */
export const MAX_OPS = 500;
/** Most group ids in one `get_groups` call. */
export const MAX_GROUP_IDS = 50;
/** Most groups or hits in one page of a list. */
export const MAX_PAGE_SIZE = 500;
/** Page size when the agent doesn't give one. */
export const DEFAULT_PAGE_SIZE = 100;
/** How long the MCP server waits for the extension before answering `timeout` (REQ-11.0.2). */
export const REQUEST_TIMEOUT_MS = 30_000;

/** Stable error codes an agent can branch on (REQ-11.0.3). */
export const ERROR_CODES = [
  'access-off',
  'read-only',
  'conflict',
  'invalid',
  'not-found',
  'locked',
  'too-large',
  'snapshot-failed',
  'rolled-back',
  'recovery-needed',
  'not-connected',
  'timeout',
  'version-mismatch',
  'busy',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Which program sent a message. The host and the MCP server together make up the connector. */
export type Side = 'extension' | 'host' | 'serve';

/** Access level each tool needs. Read tools work at Read only; write tools need Read and change. */
export const TOOL_LEVELS = {
  library_overview: 'read',
  list_groups: 'read',
  get_groups: 'read',
  search_library: 'read',
  list_open_tabs: 'read',
  list_changes: 'read',
  apply_changes: 'write',
  save_open_tabs: 'write',
  undo_last_change: 'write',
  restore_before_change: 'write',
} as const;
export type ToolName = keyof typeof TOOL_LEVELS;
export const TOOL_NAMES = Object.keys(TOOL_LEVELS) as ToolName[];

/** True when `name` is one of the fixed tools. Requests name a tool from this table, never code (REQ-9.0.4). */
export function isToolName(name: unknown): name is ToolName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(TOOL_LEVELS, name);
}

const clientInfo = z.strictObject({ name: z.string().min(1).max(200), version: z.string().max(100).optional() });
export type ClientInfo = z.infer<typeof clientInfo>;

export const errorBodySchema = z.strictObject({
  code: z.enum(ERROR_CODES),
  message: z.string(),
  detail: z.unknown().optional(),
});
export type ErrorBody = z.infer<typeof errorBodySchema>;

export const helloSchema = z.strictObject({
  type: z.literal('hello'),
  protocol: z.number().int(),
  side: z.enum(['extension', 'host', 'serve']),
  version: z.string().max(100),
  extensionId: z.string().max(100).optional(),
});
/** Sent first by every side, so a version mismatch is caught before any request (REQ-11.0.4). */
export type Hello = z.infer<typeof helloSchema>;

export const authSchema = z.strictObject({
  type: z.literal('auth'),
  secret: z.string().max(200),
  client: clientInfo,
});
/** The MCP server's first message to the host after its hello: the install secret and the agent's name (REQ-9.0.3). */
export type Auth = z.infer<typeof authSchema>;

export const clientEventSchema = z.strictObject({
  type: z.literal('client'),
  event: z.enum(['joined', 'left']),
  clientId: z.string().min(1).max(100),
  client: clientInfo.optional(),
});
/** Host to extension: an agent connected or went away, so Settings can list connected agents. */
export type ClientEvent = z.infer<typeof clientEventSchema>;

export const requestSchema = z.strictObject({
  type: z.literal('request'),
  id: z.string().min(1).max(100),
  clientId: z.string().min(1).max(100).optional(),
  tool: z.string().max(100),
  params: z.unknown(),
});
/** A tool call. `clientId` is added by the host; the MCP server never sends one. `params` is checked per tool. */
export type Request = z.infer<typeof requestSchema>;

export const responseSchema = z.union([
  z.strictObject({
    type: z.literal('response'),
    id: z.string().max(100),
    clientId: z.string().max(100).optional(),
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.strictObject({
    type: z.literal('response'),
    id: z.string().max(100),
    clientId: z.string().max(100).optional(),
    ok: z.literal(false),
    error: errorBodySchema,
  }),
]);
/** The answer to one request, routed back by `id` (and by `clientId` inside the host). */
export type Response = z.infer<typeof responseSchema>;

export const messageSchema = z.union([helloSchema, authSchema, clientEventSchema, requestSchema, responseSchema]);
export type Message = z.infer<typeof messageSchema>;

/** Parses one incoming message. Anything that isn't a known message shape returns null and is dropped. */
export function parseMessage(raw: unknown): Message | null {
  const r = messageSchema.safeParse(raw);
  return r.success ? r.data : null;
}

/** Builds an error body. Messages are sentences for the user and never quote library data (REQ-9.0.6). */
export function agentError(code: ErrorCode, message: string, detail?: unknown): ErrorBody {
  return detail === undefined ? { code, message } : { code, message, detail };
}

/** Size of a value as UTF-8 JSON, the measure the request limit uses. */
export function jsonByteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value ?? null)).length;
}

/** `too-large` when a request's parameters exceed the size limit, otherwise null. */
export function checkRequestSize(params: unknown): ErrorBody | null {
  const bytes = jsonByteLength(params);
  if (bytes <= MAX_REQUEST_BYTES) return null;
  return agentError('too-large', `The request is ${bytes} bytes; the limit is ${MAX_REQUEST_BYTES}. Split it into smaller requests.`, {
    bytes,
    limit: MAX_REQUEST_BYTES,
  });
}

const CONNECTOR = 'the connector (tabula-rasa-mcp)';
const EXTENSION = 'the Tabula Rasa extension';

/**
 * Compares the other side's hello with our protocol version. A mismatch returns `version-mismatch` naming both
 * versions and the side to update: whichever speaks the older protocol (REQ-11.0.4).
 */
export function checkHello(theirs: Pick<Hello, 'protocol' | 'side'>, ours: { side: Side; protocol?: number }): ErrorBody | null {
  const mine = ours.protocol ?? PROTOCOL;
  if (theirs.protocol === mine) return null;
  const name = (side: Side) => (side === 'extension' ? EXTENSION : CONNECTOR);
  const older = theirs.protocol < mine ? theirs.side : ours.side;
  return agentError(
    'version-mismatch',
    `${capitalize(name(ours.side))} uses protocol ${mine} but ${name(theirs.side)} uses protocol ${theirs.protocol}. Update ${name(older)}.`,
    { versions: { [ours.side]: mine, [theirs.side]: theirs.protocol }, update: older === 'extension' ? 'extension' : 'connector' },
  );
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
