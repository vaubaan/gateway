/**
 * Upstream calls of the `notion` service.
 *
 * Spec     : docs/spec/vaubaan-gateway.md §2.4 — the credential arrives
 *            decrypted in the context, is used for one call, and is never
 *            returned.
 * Handbook : docs/handbook/services/notion.md.
 * ADR      : docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md.
 *
 * Rules :
 *   - the call is read by `readNotionCall`, the classifier's own reader : the
 *     upstream arguments are the ones it returned, never `args`, so the
 *     executor is safe when called alone ;
 *   - `list_spaces` is answered from the mission's spaces, without a request ;
 *   - before the call leaves, every page or database it names is placed in
 *     its space (`placeIn`), every data source it names is one of its
 *     database's, every comment one of its page's ; anything Notion does not
 *     place is refused (an `ExecutorRefusal`, the agent reads why) ;
 *   - a search in Private is sent without a teamspace, and only the results
 *     placed in Private are given back ;
 *   - the call itself is one `tools/call` to Notion's MCP server
 *     (`callUpstreamTool`), Notion's result passed through, `isError`
 *     included ; a failure is thrown typed by the SDK.
 */

import {
  ExecutorRefusal,
  UpstreamProtocolError,
  callUpstreamTool,
  declining,
  isRecord,
  refusalResult,
  type AccountContext,
  type ExecuteContext,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readNotionCall, type CommentCheck, type Placement } from './call.ts';
import { tokenOf } from './discovery.ts';
import { undashed } from './ids.ts';
import { NOTION_MCP_SERVER, PRIVATE_REF, UPSTREAM_TOOL } from './identity.ts';
import { fetchObject, placeIn, privateTops, resultIds, structuredOf, textOf } from './place.ts';

export async function executeNotion(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  // Declined here, before any request : a result the agent reads, not an upstream failure.
  const read = readNotionCall(tool, args, ctx.resources);
  if ('denied' in read) return refusalResult(read.denied);
  const { call } = read;
  if (call.kind === 'list-spaces') return listSpacesResult(call.spaces);
  return declining(async () => {
    const token = tokenOf(ctx);
    for (const placement of call.placements) await place(ctx, token, placement);
    for (const check of call.comments) await checkComment(ctx, token, check);
    const result = await callUpstreamTool(
      ctx,
      NOTION_MCP_SERVER,
      token,
      call.upstream,
      call.arguments,
    );
    return call.filterResults ? await privateResults(ctx, token, result) : result;
  });
}

/** `list_spaces` : the mission's spaces, as discovery described them. */
function listSpacesResult(spaces: readonly Resource[]): McpToolResult {
  const listed = spaces.map((space) => ({
    space: space.ref,
    name: space.displayName,
    kind: space.ref === PRIVATE_REF ? 'private' : 'teamspace',
  }));
  return { content: [{ type: 'text', text: JSON.stringify({ spaces: listed }, null, 2) }] };
}

/** Places one page or database, and checks the data sources the call names are its own. */
async function place(ctx: AccountContext, token: string, placement: Placement): Promise<void> {
  const fetched = await placeIn(ctx, token, placement.id, placement.space);
  for (const source of placement.dataSources ?? []) {
    if (!fetched.dataSources.includes(source)) {
      throw new ExecutorRefusal(
        `collection://${source} is not a data source of the database ${placement.id}, as Notion describes it.`,
      );
    }
  }
}

/** A comment or discussion of a placed page : Notion's comments of the page must name it. */
async function checkComment(
  ctx: AccountContext,
  token: string,
  check: CommentCheck,
): Promise<void> {
  const result = await callUpstreamTool(ctx, NOTION_MCP_SERVER, token, UPSTREAM_TOOL.getComments, {
    page_id: check.page,
    include_resolved: true,
  });
  const text = result.isError === true ? '' : textOf(result).toLowerCase();
  if (!text.includes(check.comment) && !text.includes(undashed(check.comment))) {
    throw new ExecutorRefusal(
      `${check.comment} is not a comment or discussion of the page ${check.page}, as Notion lists them.`,
    );
  }
}

/**
 * The results of a search in Private that Notion places there : each result
 * fetched, kept when its top ancestor is a private top page ; the others
 * dropped without a word. An answer whose results cannot be read is refused.
 */
async function privateResults(
  ctx: AccountContext,
  token: string,
  result: McpToolResult,
): Promise<McpToolResult> {
  if (result.isError === true) return result;
  const answer = structuredOf(result);
  if (answer === null || !Array.isArray(answer.results)) {
    throw new ExecutorRefusal('Notion answered the search in a shape the gateway cannot filter.');
  }
  const tops = await privateTops(ctx, token);
  const kept = new Set<string>();
  if (tops !== null) {
    for (const id of resultIds(result)) {
      try {
        const fetched = await fetchObject(ctx, token, id);
        if (tops.has(fetched.ancestors.at(-1) ?? id)) kept.add(id);
      } catch (err) {
        // A result Notion does not describe is not placed : dropped.
        if (!(err instanceof ExecutorRefusal) && !(err instanceof UpstreamProtocolError)) throw err;
      }
    }
  }
  const results = answer.results.filter((item) => {
    if (!isRecord(item)) return false;
    const id = resultIds({ content: [], structuredContent: { results: [item] } })[0];
    return id !== undefined && kept.has(id);
  });
  const filtered = { ...answer, results };
  return {
    content: [{ type: 'text', text: JSON.stringify(filtered) }],
    structuredContent: filtered,
  };
}
