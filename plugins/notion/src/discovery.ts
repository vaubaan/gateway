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
 * "Private" is always a resource : every person has a Private section. The workspace comes
 * first, the root (SDK 6): its id from `notion-get-self`, each space's parent.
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
  type DiscoveredResources,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { notionId } from './ids.ts';
import {
  NOTION_MCP_SERVER,
  PRIVATE_REF,
  SERVICE_ID,
  SPACE_TYPE,
  UPSTREAM_TOOL,
  WORKSPACE_TYPE,
} from './identity.ts';
import { structuredOf, textOf } from './place.ts';
import { toolDrift } from './tools.ts';

/** The name of the resource that holds the person's private pages. */
export const PRIVATE_NAME = 'Private';

/** The "Private" resource of every account, under the workspace `workspace`. */
export function privateResource(workspace: string): Resource {
  return {
    service: SERVICE_ID,
    ref: PRIVATE_REF,
    type: SPACE_TYPE,
    parent: workspace,
    displayName: PRIVATE_NAME,
    metadata: { kind: 'private' },
  };
}

/** The root's name when Notion gives none: followed by the workspace id. */
export const WORKSPACE_DISPLAY_NAME = 'Notion workspace';

/**
 * The workspace of an answer of `notion-get-self`, the root (SDK 6): its id (any of
 * `workspace_id`, `workspaceId`, `workspace.id`, as a Notion id) and its name; `null` without
 * an id. The tool documents "the workspace ID and name" and declares no output schema.
 */
export function workspaceOf(answer: unknown): { id: string; name: string | null } | null {
  if (!isRecord(answer)) return null;
  const nested = isRecord(answer.workspace) ? answer.workspace : {};
  const id = notionId(answer.workspace_id ?? answer.workspaceId ?? nested.id);
  if (id === null) return null;
  const name = [answer.workspace_name, answer.workspaceName, nested.name].find(
    (v): v is string => typeof v === 'string' && v.trim() !== '',
  );
  return { id, name: name?.trim().slice(0, 200) ?? null };
}

/** The OAuth access token of the account. */
export function tokenOf(ctx: AccountContext): string {
  return expectCredentialKind(SERVICE_ID, ctx.credential, 'oauth2').accessToken;
}

/**
 * The teamspaces an answer of `notion-get-teams` lists as joined, in order, under the
 * workspace `workspace`; anything else is skipped.
 */
export function joinedTeamspaces(answer: unknown, workspace: string): Resource[] {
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
      type: SPACE_TYPE,
      parent: workspace,
      displayName: name === '' ? id : name,
      metadata: {
        kind: 'teamspace',
        ...(typeof team.role === 'string' ? { role: team.role } : {}),
      },
    });
  }
  return found;
}

/**
 * The workspace the token belongs to, the root (SDK 6), from `notion-get-self`. An answer
 * without a workspace id is Notion's failure: discovery stops rather than invent a root.
 */
async function discoverWorkspace(ctx: AccountContext): Promise<Resource> {
  const result = await callUpstreamTool(
    ctx,
    NOTION_MCP_SERVER,
    tokenOf(ctx),
    UPSTREAM_TOOL.getSelf,
    {},
  );
  const workspace = result.isError === true ? null : workspaceOf(structuredOf(result));
  if (workspace === null) {
    throw new UpstreamProtocolError(
      `${NOTION_MCP_SERVER.name}, tool ${UPSTREAM_TOOL.getSelf}: no workspace id in the answer`,
    );
  }
  return {
    service: SERVICE_ID,
    ref: workspace.id,
    type: WORKSPACE_TYPE,
    displayName: workspace.name ?? `${WORKSPACE_DISPLAY_NAME} ${workspace.id}`,
  };
}

export async function discoverNotionResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const workspace = await discoverWorkspace(ctx);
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
  const cut = isRecord(answer) && answer.hasMore === true;
  if (cut) {
    ctx.logger?.warn('Notion lists at most ten joined teamspaces; the others are not discovered');
  }
  await reportDrift(ctx);
  const resources = [
    workspace,
    ...joinedTeamspaces(answer, workspace.ref),
    privateResource(workspace.ref),
  ];
  // A cut list: the teamspaces Notion did not list are not taken for gone.
  return cut ? { resources, truncated: true } : resources;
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
