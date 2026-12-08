/**
 * Resource discovery of the `notion` service : one resource per teamspace the
 * person has joined, and one for their private pages.
 *
 * Handbook : docs/handbook/services/notion.md.
 * ADR      : docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md.
 *
 * `notion-get-teams` answers (2026-12-03) `{ joinedTeams: [{ type: 'team',
 * id, name, in_trash, role }], otherTeams: […], hasMore }`, at most ten per
 * group. A teamspace the person has not joined is not a resource (Notion
 * does not let them open its pages anyway) ; one in the trash neither.
 * "Private" is always a resource : every person has a Private section.
 *
 * Discovery also compares Notion's live tool list with the model and logs
 * the differences.
 *
 * A teamspace joined later appears at the next discovery, and is covered by
 * a mission holding, now and later, a label it carries (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 */

import {
  UpstreamProtocolError,
  callUpstreamTool,
  expectCredentialKind,
  isRecord,
  mcpRequest,
  type AccountContext,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { notionId } from './ids.ts';
import { NOTION_MCP_SERVER, PRIVATE_REF, SERVICE_ID, UPSTREAM_TOOL } from './identity.ts';
import { structuredOf, textOf } from './place.ts';
import { toolDrift } from './tools.ts';

/** The name of the resource that holds the person's private pages. */
export const PRIVATE_NAME = 'Private';

/** The "Private" resource of every account. */
export const PRIVATE_RESOURCE: Resource = {
  service: SERVICE_ID,
  ref: PRIVATE_REF,
  displayName: PRIVATE_NAME,
  metadata: { kind: 'private' },
};

/** The OAuth access token of the account. */
export function tokenOf(ctx: AccountContext): string {
  return expectCredentialKind(SERVICE_ID, ctx.credential, 'oauth2').accessToken;
}

/** The teamspaces an answer of `notion-get-teams` lists as joined, in order ; anything else is skipped. */
export function joinedTeamspaces(answer: unknown): Resource[] {
  if (!isRecord(answer) || !Array.isArray(answer.joinedTeams)) return [];
  const found: Resource[] = [];
  for (const team of answer.joinedTeams) {
    if (!isRecord(team) || team.in_trash === true) continue;
    const id = notionId(team.id);
    const name = typeof team.name === 'string' ? team.name.trim().slice(0, 200) : '';
    if (id === null || found.some((r) => r.ref === id)) continue;
    found.push({
      service: SERVICE_ID,
      ref: id,
      displayName: name === '' ? id : name,
      metadata: {
        kind: 'teamspace',
        ...(typeof team.role === 'string' ? { role: team.role } : {}),
      },
    });
  }
  return found;
}

export async function discoverNotionResources(ctx: AccountContext): Promise<readonly Resource[]> {
  const result = await callUpstreamTool(
    ctx,
    NOTION_MCP_SERVER,
    tokenOf(ctx),
    UPSTREAM_TOOL.getTeams,
    {},
  );
  if (result.isError === true) {
    throw new UpstreamProtocolError(
      `${NOTION_MCP_SERVER.name}, tool ${UPSTREAM_TOOL.getTeams} failed: ${textOf(result).slice(0, 300)}`,
    );
  }
  const answer = structuredOf(result);
  if (isRecord(answer) && answer.hasMore === true) {
    ctx.logger?.warn('Notion lists at most ten joined teamspaces; the others are not discovered');
  }
  await reportDrift(ctx);
  return [...joinedTeamspaces(answer), PRIVATE_RESOURCE];
}

/**
 * Compares Notion's live `tools/list` with the plugin's model and logs the
 * differences (names only) : the signal to capture the list again. Never
 * fails a discovery.
 */
async function reportDrift(ctx: AccountContext): Promise<void> {
  try {
    const drift = toolDrift(
      await mcpRequest(ctx, NOTION_MCP_SERVER, tokenOf(ctx), 'tools/list', {}),
    );
    if (drift.gone.length + drift.unmodelled.length + Object.keys(drift.arguments).length > 0) {
      ctx.logger?.warn(
        "Notion's MCP tools differ from the plugin's model; capture them again (handbook services/notion, Procedures)",
        { gone: drift.gone, unmodelled: drift.unmodelled, arguments: drift.arguments },
      );
    }
  } catch (err) {
    ctx.logger?.debug('tools/list of the Notion MCP server not compared', {
      error_class: err instanceof Error ? err.name : typeof err,
    });
  }
}
