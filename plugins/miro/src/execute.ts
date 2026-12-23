/**
 * Upstream calls of the `miro` service, and resource discovery.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §2.4 — the credential arrives
 *            decrypted in the context, is used for one call, and is never
 *            returned.
 * Handbook : docs/handbook/services/miro.md.
 *
 * Rules :
 *   - the call is read by `readMiroCall`, the reader `parts` uses too : the
 *     upstream arguments are the ones it returned (with `miro_url` written by
 *     the gateway), never `args`, so the executor is safe when called alone ;
 *   - `list_boards` is answered from the mission's boards, without a request ;
 *   - every other tool is one `tools/call` to Miro's MCP server through the
 *     SDK's client (`callUpstreamTool`), with the OAuth access token of the
 *     account ; Miro's tool result is passed through (its `isError`
 *     included) — the agent reads Miro's words ; a failure is thrown typed
 *     (401 / 403 `UpstreamAuthError`, another status `UpstreamHttpError`, a
 *     JSON-RPC error frame `UpstreamProtocolError`) ;
 *   - what Miro answers is untrusted : discovery reads board ids through
 *     their grammar and keeps only what it recognises as a board.
 */

import {
  CredentialRefusal,
  UpstreamAuthError,
  UpstreamProtocolError,
  callUpstreamTool,
  expectCredentialKind,
  mcpRequest,
  refusalResult,
  type AccountContext,
  type ExecuteContext,
  type McpToolResult,
  type DiscoveredResources,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readMiroCall } from './call.ts';
import { boardIdOfUrl, boardRefOf, boardUrlOf, MIRO_BOARD_ID } from './identifiers.ts';
import {
  BOARD_LOCATOR,
  BOARD_TYPE,
  MIRO_BOARD_URL_BASE,
  MIRO_MCP_SERVER,
  MIRO_TEAM_ID,
  SERVICE_ID,
  TEAM_TYPE,
  UPSTREAM_TOOL,
} from './identity.ts';
import { UPSTREAM_TOOL_LIST, type UpstreamTool } from './tools.ts';

/** Discovery keeps at most this many boards (a logger warning says so). */
export const MAX_DISCOVERED_BOARDS = 500;

/** The root's name when no board answer gives its team's name: followed by the team id. */
export const TEAM_DISPLAY_NAME = 'Miro team';

/**
 * What a person reads when Miro refuses its MCP server to an account that
 * has just authorized it : a plugin-written sentence (`CredentialRefusal`),
 * shown on the connect page. ⚠ That Miro answers 403 in this case is
 * assumed, not observed.
 */
export const MCP_SERVER_REFUSED =
  "Miro refused its MCP server to this account. On a Miro Enterprise plan, an administrator first enables Miro's MCP server for the organisation (Miro admin guide, 'Miro MCP Server'); then reconnect the account.";

/** The OAuth access token of the account. */
function tokenOf(ctx: AccountContext): string {
  return expectCredentialKind(SERVICE_ID, ctx.credential, 'oauth2').accessToken;
}

export async function executeMiro(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  // Declined here, before any request : a result the agent reads, not an upstream failure.
  const read = readMiroCall(tool, args, ctx.resources);
  if ('denied' in read) return refusalResult(read.denied);
  const { call } = read;
  if (call.kind === 'list-boards') return listBoardsResult(call.boards);
  return callUpstreamTool(ctx, MIRO_MCP_SERVER, tokenOf(ctx), call.upstream, call.arguments);
}

/** `list_boards` : the mission's boards, as discovery described them. */
function listBoardsResult(boards: readonly Resource[]): McpToolResult {
  const listed = boards.map((board) => ({
    board: board.ref,
    name: board.displayName,
    url: typeof board.metadata?.url === 'string' ? board.metadata.url : boardUrlOf(board.ref, null),
  }));
  return { content: [{ type: 'text', text: JSON.stringify({ boards: listed }, null, 2) }] };
}

// ─────────────────────────────────────────────────────────────────────────────
// Discovery
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The page size of discovery : the maximum `board_search_boards` accepts
 * (`limit`, 1–50, default 20 — captured 2026-10-23).
 */
export const DISCOVERY_PAGE_SIZE = 50;

/**
 * The boards of the team the person chose when they authorized the gateway,
 * from Miro's `board_search_boards` (no query : every board), page by page
 * (`limit` / `offset`) while Miro says `has_more`, up to the ceiling. Its
 * answer (captured schema : `{ data: [{ name, miro_url, … }], total,
 * has_more }`) is read leniently and strictly at once : a board is an object
 * whose link is a board URL (and whose id, when it has one, is that
 * board's), or a board URL in a text that is not JSON ; nothing else.
 *
 * Also compares Miro's live `tools/list` with the plugin's model and logs
 * the differences (names only) : the signal to capture the tool list again.
 * A list the ceiling cut is flagged (`truncated`): the host then marks no
 * board it did not see as gone.
 */
export async function discoverMiroResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const token = tokenOf(ctx);
  const found = new Map<string, Resource>();
  let teamName: string | null = null;
  for (let offset = 0; found.size <= MAX_DISCOVERED_BOARDS; offset += DISCOVERY_PAGE_SIZE) {
    const answer = await searchBoards(ctx, token, offset);
    teamName ??= teamNameIn(answer);
    const before = found.size;
    for (const board of boardsIn(answer)) {
      if (!found.has(board.ref)) found.set(board.ref, board);
    }
    // A page that adds nothing ends it too : a server that ignores `offset`
    // would otherwise be asked for the same page until the ceiling.
    if (!hasMore(answer) || found.size === before) break;
  }
  const boards = [...found.values()];
  // The loop leaves past the ceiling only when Miro still had boards to give.
  const cut = boards.length > MAX_DISCOVERED_BOARDS;
  if (cut) {
    ctx.logger?.warn('discovery stopped at the board ceiling', {
      found: boards.length,
      kept: MAX_DISCOVERED_BOARDS,
    });
  }
  await reportDrift(ctx, token);
  const teamId = await teamIdOf(ctx, token);
  const team: Resource = {
    service: SERVICE_ID,
    ref: teamId,
    type: TEAM_TYPE,
    displayName: teamName ?? `${TEAM_DISPLAY_NAME} ${teamId}`,
  };
  const resources = [
    team,
    ...boards.slice(0, MAX_DISCOVERED_BOARDS).map((board) => ({ ...board, parent: teamId })),
  ];
  return cut ? { resources, truncated: true } : resources;
}

/**
 * The id of the team the token belongs to, the root's ref (SDK 6): `team_id` of
 * `user_who_am_i`, a tool of Miro's MCP server no agent is given. An answer without a team id
 * of the grammar is Miro's failure: discovery stops rather than invent a root.
 */
async function teamIdOf(ctx: AccountContext, token: string): Promise<string> {
  const answer = await callUpstreamTool(ctx, MIRO_MCP_SERVER, token, UPSTREAM_TOOL.userWhoAmI, {});
  const id = answer.isError === true ? null : teamIdIn(answer);
  if (id === null) {
    throw new UpstreamProtocolError(
      `${MIRO_MCP_SERVER.name}, tool ${UPSTREAM_TOOL.userWhoAmI}: no team id in the answer`,
    );
  }
  return id;
}

/** `team_id` of an answer of `user_who_am_i`, structured or as JSON text; `null` otherwise. */
export function teamIdIn(result: McpToolResult): string | null {
  const read = (value: unknown): string | null => {
    if (typeof value !== 'object' || value === null) return null;
    const id = (value as Record<string, unknown>).team_id;
    return typeof id === 'string' && MIRO_TEAM_ID.test(id) ? id : null;
  };
  const structured = read(result.structuredContent);
  if (structured !== null) return structured;
  for (const block of result.content) {
    if (block.type !== 'text') continue;
    try {
      const id = read(JSON.parse(block.text));
      if (id !== null) return id;
    } catch {
      // Not JSON: no team id here.
    }
  }
  return null;
}

/** The first `team_name` an answer of `board_search_boards` gives a board; `null` otherwise. */
export function teamNameIn(result: McpToolResult): string | null {
  const read = (value: unknown): string | null => {
    if (typeof value !== 'object' || value === null) return null;
    const data = (value as Record<string, unknown>).data;
    if (!Array.isArray(data)) return null;
    for (const board of data as unknown[]) {
      const name =
        typeof board === 'object' && board !== null
          ? (board as Record<string, unknown>).team_name
          : undefined;
      if (typeof name === 'string' && name.trim() !== '') return name.trim().slice(0, 200);
    }
    return null;
  };
  const structured = read(result.structuredContent);
  if (structured !== null) return structured;
  for (const block of result.content) {
    if (block.type !== 'text') continue;
    try {
      const name = read(JSON.parse(block.text));
      if (name !== null) return name;
    } catch {
      // Not JSON: no team name here.
    }
  }
  return null;
}

/** One page of `board_search_boards`. */
async function searchBoards(
  ctx: AccountContext,
  token: string,
  offset: number,
): Promise<McpToolResult> {
  let answer: McpToolResult;
  try {
    answer = await callUpstreamTool(ctx, MIRO_MCP_SERVER, token, UPSTREAM_TOOL.boardSearchBoards, {
      limit: DISCOVERY_PAGE_SIZE,
      offset,
    });
  } catch (err) {
    if (err instanceof UpstreamAuthError && err.upstreamStatus === 403) {
      throw new CredentialRefusal(MCP_SERVER_REFUSED, 403);
    }
    throw err;
  }
  if (answer.isError === true) {
    // Miro answered, and refused : its failure, not the plugin's.
    throw new UpstreamProtocolError(
      `${MIRO_MCP_SERVER.name}, tool ${UPSTREAM_TOOL.boardSearchBoards} failed: ${textOf(answer)}`,
    );
  }
  return answer;
}

/** Whether Miro says another page follows (`has_more: true`, structured or as JSON text). */
export function hasMore(result: McpToolResult): boolean {
  const says = (value: unknown): boolean =>
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).has_more === true;
  if (says(result.structuredContent)) return true;
  return result.content.some((block) => {
    if (block.type !== 'text') return false;
    try {
      return says(JSON.parse(block.text));
    } catch {
      return false;
    }
  });
}

function textOf(result: McpToolResult): string {
  return result.content
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join(' ')
    .slice(0, 300);
}

interface FoundBoard {
  readonly id: string;
  readonly name: string | null;
}

// The id ends where a character of the grammar stops : Miro writes board URLs
// with and without the trailing slash.
const BOARD_LINK =
  /https:\/\/miro\.com\/app\/board\/([A-Za-z0-9_-]{1,62}={0,2})(?![A-Za-z0-9_=-])/g;
const ALL_DIGITS = /^[0-9]+$/;

/** The boards an answer of `board_search_boards` names, deduplicated, in order. */
export function boardsIn(result: McpToolResult): Resource[] {
  const found = new Map<string, FoundBoard>();
  const add = (board: FoundBoard): void => {
    const known = found.get(board.id);
    if (!known || (known.name === null && board.name !== null)) found.set(board.id, board);
  };
  const visit = (value: unknown, depth: number): void => {
    if (depth > 8 || typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((v) => visit(v, depth + 1));
      return;
    }
    const board = boardObject(value as Record<string, unknown>);
    if (board) add(board);
    Object.values(value).forEach((v) => visit(v, depth + 1));
  };
  if (result.structuredContent) visit(result.structuredContent, 0);
  for (const block of result.content) {
    if (block.type !== 'text') continue;
    try {
      visit(JSON.parse(block.text), 0);
      // JSON : the board objects are the answer ; a link elsewhere in it may name any board.
      continue;
    } catch {
      // Not JSON : the board links in the text are what there is.
    }
    for (const match of block.text.matchAll(BOARD_LINK)) {
      const id = match[1];
      if (id !== undefined) add({ id, name: null });
    }
  }
  const resources: Resource[] = [];
  for (const board of found.values()) {
    const ref = boardRefOf(board.id);
    if (ref === null) continue;
    resources.push({
      service: SERVICE_ID,
      ref,
      type: BOARD_TYPE,
      displayName: board.name ?? board.id,
      metadata: { url: `${MIRO_BOARD_URL_BASE}${board.id}/` },
    });
  }
  return resources;
}

/** An item's link : a board URL that points at one of its items. */
const ITEM_LINK = /[?&#](moveToWidget|focusWidget)=/;

/**
 * An object that describes a board : either an id of the board grammar with
 * that board's link (or `type: board`), or — Miro's `BoardSummary`, which
 * has no id — no id and the link of one board, not of an item of it.
 */
function boardObject(o: Record<string, unknown>): FoundBoard | null {
  const links = [o.viewLink, o.url, o.link, o.boardUrl, o.miro_url].filter(
    (v): v is string => typeof v === 'string',
  );
  let id: string;
  if (o.id !== undefined) {
    const own = o.id;
    if (typeof own !== 'string' || !MIRO_BOARD_ID.test(own) || ALL_DIGITS.test(own)) return null;
    const linked = links.some((link) => boardIdOfUrl(link.split(/[?#]/)[0]) === own);
    if (!linked && o.type !== 'board') return null;
    id = own;
  } else {
    const boards = new Set(
      links
        .filter((link) => !ITEM_LINK.test(link))
        .map((link) => boardIdOfUrl(link.split(/[?#]/)[0]))
        .filter((board): board is string => board !== null),
    );
    const [only] = boards;
    if (boards.size !== 1 || only === undefined) return null;
    id = only;
  }
  const name = [o.name, o.title].find((v): v is string => typeof v === 'string' && v.trim() !== '');
  return { id, name: name?.trim().slice(0, 200) ?? null };
}

/** What differs between Miro's live tool list and the plugin's model : names only. */
export interface ToolDrift {
  /** Upstream tools the model has and Miro no longer lists. */
  readonly gone: readonly string[];
  /** Tools Miro lists that the model does not know. */
  readonly unmodelled: readonly string[];
  /** Per modelled tool, the argument names that differ (`+` Miro only, `-` model only). */
  readonly arguments: Readonly<Record<string, readonly string[]>>;
}

/** The drift between a live `tools/list` answer and the model. */
export function toolDrift(
  live: unknown,
  model: readonly UpstreamTool[] = UPSTREAM_TOOL_LIST.tools,
): ToolDrift {
  const listed = Array.isArray((live as { tools?: unknown } | null)?.tools)
    ? ((live as { tools: unknown[] }).tools.filter(
        (t) =>
          typeof t === 'object' && t !== null && typeof (t as { name?: unknown }).name === 'string',
      ) as { name: string; inputSchema?: { properties?: Record<string, unknown> } }[])
    : [];
  const liveByName = new Map(listed.map((t) => [t.name, t] as const));
  const modelByName = new Map(model.map((t) => [t.name, t] as const));
  const args: Record<string, string[]> = {};
  for (const tool of model) {
    const other = liveByName.get(tool.name);
    if (!other) continue;
    const mine = new Set(Object.keys(tool.inputSchema.properties));
    const theirs = new Set(Object.keys(other.inputSchema?.properties ?? {}));
    const diff = [
      ...[...theirs].filter((n) => !mine.has(n)).map((n) => `+${n}`),
      ...[...mine].filter((n) => !theirs.has(n)).map((n) => `-${n}`),
    ];
    if (diff.length > 0) args[tool.name] = diff;
  }
  return {
    gone: model.map((t) => t.name).filter((n) => !liveByName.has(n)),
    unmodelled: listed.map((t) => t.name).filter((n) => !modelByName.has(n)),
    arguments: args,
  };
}

/** Logs the drift of the live tool list ; never fails a discovery. */
async function reportDrift(ctx: AccountContext, token: string): Promise<void> {
  try {
    const drift = toolDrift(await mcpRequest(ctx, MIRO_MCP_SERVER, token, 'tools/list', {}));
    if (drift.gone.length + drift.unmodelled.length + Object.keys(drift.arguments).length > 0) {
      ctx.logger?.warn(
        "Miro's MCP tools differ from the plugin's model; capture them again (handbook services/miro, Procedures)",
        {
          locator: BOARD_LOCATOR,
          gone: drift.gone,
          unmodelled: drift.unmodelled,
          arguments: drift.arguments,
        },
      );
    }
  } catch (err) {
    ctx.logger?.debug('tools/list of the Miro MCP server not compared', {
      error_class: err instanceof Error ? err.name : typeof err,
    });
  }
}
