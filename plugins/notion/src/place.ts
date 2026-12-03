/**
 * Where a Notion page is : the filter that keeps a call inside the mission's
 * teamspaces and Private.
 *
 * Handbook : docs/handbook/services/notion.md.
 * ADR      : docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md
 *            (a filter fed by Notion's search index, not a proof ; owner,
 *            2026-12-03) ; threat model A49.
 *
 * Notion MCP gives no teamspace for a page. What it gives, and what this
 * module reads, nothing more (no cache : every call places its pages again) :
 *   - `notion-fetch` : the page's title and its `<ancestor-path>`, the pages
 *     and databases above it up to the top one — sometimes empty, even for a
 *     deep page (observed 2026-12-03) ;
 *   - `notion-list-private-pages` : the top pages and databases of the
 *     person's Private section, complete (cursor pages) ;
 *   - `notion-search` with `teamspace_id` : the pages Notion's index places
 *     in a teamspace.
 *
 * A page is in Private when its top ancestor (the page itself when the path
 * is empty) is one of the private top pages. It is in teamspace R when a
 * search in R for its title returns it. Anything else is unknown, and the
 * call is refused : never inferred, never retried another way.
 */

import {
  ExecutorRefusal,
  UpstreamProtocolError,
  callUpstreamTool,
  isRecord,
  type AccountContext,
  type McpToolResult,
} from '@vaubaan/plugin-sdk';

import { notionId } from './ids.ts';
import { NOTION_MCP_SERVER, PRIVATE_REF, UPSTREAM_TOOL } from './identity.ts';

/** The page size of `notion-list-private-pages` (its maximum, 1-200). */
export const PRIVATE_PAGE_SIZE = 200;
/** Most cursor pages of the private list read for one call ; beyond, the list is incomplete and nothing is placed in Private. */
export const MAX_PRIVATE_PAGES = 10;

/** What `notion-fetch` says of an object : its title and the ids above it, nearest first. */
export interface Fetched {
  readonly id: string;
  readonly title: string | null;
  readonly ancestors: readonly string[];
  /** The `collection://` data sources a database answer names. */
  readonly dataSources: readonly string[];
}

/** The text of a tool result : its text blocks, joined. */
export function textOf(result: McpToolResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

/** The structured answer of a tool result, or its first text block read as JSON, or `null`. */
export function structuredOf(result: McpToolResult): Record<string, unknown> | null {
  if (isRecord(result.structuredContent)) return result.structuredContent;
  for (const block of result.content) {
    if (block.type !== 'text') continue;
    try {
      const parsed: unknown = JSON.parse(block.text);
      if (isRecord(parsed)) return parsed;
    } catch {
      // Not JSON.
    }
  }
  return null;
}

const NOTION_URL_ID =
  /https:\/\/(?:app\.notion\.com\/p|www\.notion\.so|notion\.so)\/(?:[^"\s?#]*?-)?([0-9a-fA-F]{32})(?=[?#"\s]|$)/;

/** The id at the end of a Notion page URL, canonical, or `null`. */
export function idOfUrl(url: string): string | null {
  const match = NOTION_URL_ID.exec(url);
  return match?.[1] === undefined ? null : notionId(match[1]);
}

/** An id, or a Notion URL ending in one, canonical ; `null` otherwise. */
export function idOrUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return notionId(value) ?? idOfUrl(value);
}

const ANCESTOR_PATH = /<ancestor-path>([\s\S]*?)<\/ancestor-path>/;
const URL_ATTRIBUTE = /\burl="([^"]+)"/g;
/**
 * A database's own data source : `<data-source url="{{collection://…}}">`, the
 * braces as Notion wrote them on 2026-12-03 (accepted without them too). The
 * `collection://` URLs elsewhere in the answer (relation targets, views) are
 * not the database's.
 */
const DATA_SOURCE_TAG =
  /<data-source\b[^>]*\burl="(?:\{\{)?(collection:\/\/[0-9a-fA-F-]{32,36})(?:\}\})?"/g;

/**
 * Reads an answer of `notion-fetch`. The ancestors are the page and database
 * URLs inside `<ancestor-path>`, in Notion's order (nearest first) ; a
 * `collection://` parent is skipped (its database follows). An answer without
 * the tag, or one that names another object, is Notion's failure.
 */
export function readFetched(id: string, result: McpToolResult): Fetched {
  const structured = structuredOf(result);
  const text = typeof structured?.text === 'string' ? structured.text : textOf(result);
  const path = ANCESTOR_PATH.exec(text);
  if (path === null) {
    throw new UpstreamProtocolError(
      `${NOTION_MCP_SERVER.name}: notion-fetch gave no ancestor path`,
    );
  }
  const ancestors: string[] = [];
  for (const match of (path[1] ?? '').matchAll(URL_ATTRIBUTE)) {
    const ancestor = match[1] === undefined ? null : idOfUrl(match[1]);
    if (ancestor !== null && ancestor !== id && !ancestors.includes(ancestor)) {
      ancestors.push(ancestor);
    }
  }
  const dataSources = [...text.matchAll(DATA_SOURCE_TAG)]
    .map((m) => dataSourceId(m[1]))
    .filter((d): d is string => d !== null);
  const title = typeof structured?.title === 'string' ? structured.title.trim() : '';
  return { id, title: title === '' ? null : title, ancestors, dataSources };
}

/** The id of a `collection://` data source URL (or a bare id), canonical, or `null`. */
export function dataSourceId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return notionId(value.startsWith('collection://') ? value.slice('collection://'.length) : value);
}

/** Fails a placing request Notion answered with `isError` : the call is refused, not retried. */
function checked(result: McpToolResult, tool: string): McpToolResult {
  if (result.isError === true) {
    throw new ExecutorRefusal(
      `Notion did not answer ${tool} while placing the call: ${textOf(result).slice(0, 200)}`,
    );
  }
  return result;
}

/** `notion-fetch` of one object. */
export async function fetchObject(
  ctx: AccountContext,
  token: string,
  id: string,
): Promise<Fetched> {
  const result = await callUpstreamTool(ctx, NOTION_MCP_SERVER, token, UPSTREAM_TOOL.fetch, { id });
  return readFetched(id, checked(result, UPSTREAM_TOOL.fetch));
}

/** The ids of the objects a search or a list answer names (`results[].id`, or `results[].url`). */
export function resultIds(result: McpToolResult): string[] {
  const structured = structuredOf(result);
  const results = structured?.results;
  if (!Array.isArray(results)) return [];
  const ids: string[] = [];
  for (const item of results) {
    if (!isRecord(item)) continue;
    const id = notionId(item.id) ?? (typeof item.url === 'string' ? idOfUrl(item.url) : null);
    if (id !== null && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The top pages and databases of the person's Private section, every cursor page ; `null` past the bound. */
export async function privateTops(
  ctx: AccountContext,
  token: string,
): Promise<ReadonlySet<string> | null> {
  const tops = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PRIVATE_PAGES; page++) {
    const result = checked(
      await callUpstreamTool(ctx, NOTION_MCP_SERVER, token, UPSTREAM_TOOL.listPrivatePages, {
        limit: PRIVATE_PAGE_SIZE,
        ...(cursor === undefined ? {} : { cursor }),
      }),
      UPSTREAM_TOOL.listPrivatePages,
    );
    for (const id of resultIds(result)) tops.add(id);
    const next = structuredOf(result)?.next_cursor ?? structuredOf(result)?.cursor;
    if (typeof next !== 'string' || next === '' || next === cursor) return tops;
    cursor = next;
  }
  return null;
}

/** Whether a search in `teamspace` for `title` returns `id`. */
export async function foundInTeamspace(
  ctx: AccountContext,
  token: string,
  teamspace: string,
  id: string,
  title: string,
): Promise<boolean> {
  const result = checked(
    await callUpstreamTool(ctx, NOTION_MCP_SERVER, token, UPSTREAM_TOOL.search, {
      query: title,
      teamspace_id: teamspace,
    }),
    UPSTREAM_TOOL.search,
  );
  return resultIds(result).includes(id);
}

/** The sentence of a page the filter does not place in the space of the call. */
export function notPlaced(id: string, space: string): string {
  const where = space === PRIVATE_REF ? 'your private pages' : `the teamspace ${space}`;
  return `Notion does not place ${id} in ${where}, the space of this call. A page just created, moved or renamed may take a moment to reach Notion's search; a page whose place Notion does not give is refused.`;
}

/**
 * Places `id` in `space` (a teamspace id, or `private`), or throws the
 * refusal. Returns what `notion-fetch` said of it.
 */
export async function placeIn(
  ctx: AccountContext,
  token: string,
  id: string,
  space: string,
): Promise<Fetched> {
  const fetched = await fetchObject(ctx, token, id);
  if (space === PRIVATE_REF) {
    const tops = await privateTops(ctx, token);
    const top = fetched.ancestors.at(-1) ?? id;
    if (tops === null || !tops.has(top)) throw new ExecutorRefusal(notPlaced(id, space));
    return fetched;
  }
  if (fetched.title === null || !(await foundInTeamspace(ctx, token, space, id, fetched.title))) {
    throw new ExecutorRefusal(notPlaced(id, space));
  }
  return fetched;
}
