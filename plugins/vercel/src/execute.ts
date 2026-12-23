/**
 * Upstream calls of the `vercel` service (discovery: `discovery.ts`).
 *
 * Spec : docs/spec/vaubaan-gateway.md §2.4 (the credential arrives decrypted
 *        in the context, is used for one call, never returned), §5.
 * ADR  : docs/decisions/rewrap-official-mcps.md (`tools/call` forward to
 *        https://mcp.vercel.com/, custom tools on https://api.vercel.com).
 *
 * Two upstream surfaces, one bearer :
 *   - the rewrapped tools are one `tools/call` to the official Vercel MCP
 *     server through the SDK's client (`callUpstreamTool`) ; Vercel's tool
 *     result is passed through, its own `isError` included ;
 *   - the 14 custom tools, and the rewrapped reads of `REST_READ_TOOLS`
 *     (`rest-reads.ts`), hit the REST API directly (`httpJson`) ;
 *     `list_projects` answers the mission's projects without a request.
 *
 * Rules :
 *   - `fetch` and the signal come from the context, never from the global ;
 *   - a service failure is **thrown**, never returned : 401 / 403 from
 *     either surface → `UpstreamAuthError` (the host marks the account
 *     `expired` on a 401), any other failed status → `UpstreamHttpError`, a
 *     JSON-RPC error frame, an answer that is not JSON or not of the
 *     expected shape → `UpstreamProtocolError`, a network failure → the error
 *     itself. The host records it as `upstream_error` in the audit ;
 *   - what this executor declines itself (an argument it cannot read, a
 *     target outside the mission, a deployment it could not bind) is an
 *     `ExecutorRefusal`, which `declining` returns as an `isError` result ;
 *   - the team is the credential's `team_id`, and nothing else : a `teamId`
 *     argument that is not exactly that value (another string, a non-string)
 *     is refused before any network call, and the value sent upstream is
 *     always written from the credential, on both surfaces ;
 *   - an account scoped to one project (`project_id`, ADR
 *     one-place-to-authorize-services-token-first, amendment 2026-11-11)
 *     refuses every `teamId` argument and names no team to the REST API
 *     (Vercel infers it from the token) ; Vercel's MCP server rejects such a
 *     token (401 `invalid_token`) : only the reads the REST API serves run
 *     (`REST_READ_TOOLS`) and `web_fetch_vercel_url` (`preview-fetch.ts`),
 *     every other rewrapped tool is refused before any request ; a call
 *     naming another project is refused, and discovery returns that project
 *     alone ;
 *   - the call is read by `readVercelCall`, the reading `parts` and the
 *     classifier share : the project is the one it resolved, and the argument
 *     is overwritten with it, never forwarded as received ; an
 *     `upsert_env_var` `target` is written from the environments it read
 *     (absent or `[]` is all three, sent as such), never forwarded as received ;
 *   - a tool addressed by a deployment id or URL is forwarded only after the
 *     deployment was resolved through the REST API under the pinned team and
 *     found to belong to that project (`bindDeployments`) ;
 *   - `list_teams` answers the account's team alone (`team-list.ts`) : Vercel
 *     lists every team of the token's user ;
 *   - a tool that cannot be bound to a project (`UNBOUND_TOOLS`), an unknown
 *     tool, or a rewrapped tool that cannot carry the team and was not
 *     reviewed (`TEAMLESS_UPSTREAM_TOOLS`) is refused.
 */

import {
  ExecutorRefusal,
  UpstreamAuthError,
  UpstreamHttpError,
  anyJson,
  callUpstreamTool,
  declining,
  isRecord,
  jsonResult,
  pathIdent,
  type ExecuteContext,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import {
  domainName,
  ENVIRONMENT_NAME,
  isAccountTool,
  isClassifiedTool,
  MALFORMED_DOMAIN,
  MALFORMED_DOMAIN_NAME,
  MALFORMED_ENV_VAR_ID,
  readVercelCall,
  unboundToolDenial,
  undeclaredArgument,
  type DeploymentTarget,
} from './call.ts';
import { vercelAuth, type VercelAuth } from './credential.ts';
import { TOOL, VERCEL_MCP_SERVER } from './identity.ts';
import {
  buildLogsQuery,
  listDeploymentsQuery,
  missionProjects,
  projectModeRefusal,
  REST_READ_TOOLS,
  shapeBuildLogs,
} from './rest-reads.ts';
import {
  automationBypassSecret,
  fetchPreview,
  previewRequestUrl,
  type PreviewPage,
} from './preview-fetch.ts';
import { PROJECT_TOOLS, redactProjectResult } from './project-redact.ts';
import { redactEncryptedEnvListing } from './redact.ts';
import { teamListResult } from './team-list.ts';
import {
  isCustomTool,
  toUpstreamName,
  toolAcceptsArgument,
  UNBOUND_TOOLS,
  vercelToolByName,
} from './tools.ts';
import {
  callOf,
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  rest,
  teamQuery,
  type RestMethod,
  type VercelCall,
} from './vercel-call.ts';

/**
 * Rewrapped tools whose upstream schema is closed and has no `teamId` : the
 * forward cannot carry the account's team. Each one is reviewed here, with
 * the reason the call stays inside the pinned team. A rewrapped tool in that
 * situation and absent from this list is refused by `execute`.
 */
export const TEAMLESS_UPSTREAM_TOOLS: Readonly<Record<string, string>> = {
  [TOOL.searchVercelDocumentation]:
    'Public documentation search : the answer does not depend on a team and reads no team data.',
  [TOOL.checkDomainAvailabilityAndPrice]:
    'Registrar lookup of public availability and price : reads no team data.',
  [TOOL.getAccessToVercelUrl]:
    'Addressed by URL : the deployment is first resolved through the REST API under the pinned team and must belong to the mission project.',
  [TOOL.webFetchVercelUrl]:
    'Addressed by URL : the deployment is first resolved through the REST API under the pinned team and must belong to the mission project.',
};

/** Vercel's message on a project without any firewall configuration. */
const FIREWALL_CONFIG_NOT_FOUND = 'Config not found';

// ─────────────────────────────────────────────────────────────────────────────
// Plugin entry points
// ─────────────────────────────────────────────────────────────────────────────

export async function executeVercel(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  const auth = vercelAuth(ctx.credential);
  const call = callOf(ctx, auth);
  const { token } = auth;
  return declining(async () => {
    const pinned = pinArgs(tool, args, auth, ctx.resources);
    const bound = await bindDeployments(call, tool, pinned);
    const result = isCustomTool(tool)
      ? jsonResult(await executeCustom(call, tool, bound.args))
      : REST_READ_TOOLS.has(tool)
        ? jsonResult(await executeRestRead(call, tool, bound, ctx.resources))
        : auth.mode === 'project' && tool === TOOL.webFetchVercelUrl
          ? jsonResult(await executeProjectFetch(call, bound, auth.projectId))
          : await callUpstreamTool(ctx, VERCEL_MCP_SERVER, token, toUpstreamName(tool), bound.args);
    // Vercel lists every team of the token's user: keep the account's (`team-list.ts`).
    if (tool === TOOL.listTeams) return teamListResult(result, call.teamId ?? '');
    // A project object carries env values and deploy-hook URLs (`project-redact.ts`).
    return PROJECT_TOOLS.has(tool) ? redactProjectResult(result) : result;
  });
}

interface PinnedArgs {
  readonly args: Record<string, unknown>;
  readonly projectRef: string | null;
  /** The deployments `readVercelCall` read, to verify before the forward. */
  readonly deployments: readonly DeploymentTarget[];
}

/**
 * Write the two arguments the mission leaves no choice over — the team of the
 * credential and the project `readVercelCall` resolved — and refuse what cannot
 * be pinned or read (`ExecutorRefusal`). No network call.
 *
 * The caller's `teamId` and `projectId` are never copied : they are checked,
 * dropped, then written again from the credential and from the reading
 * wherever the tool can receive them (declared property, or open schema). An
 * `upsert_env_var` `target` is written from the environments the reading
 * judged, the ones `parts` split the call on.
 */
function pinArgs(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  auth: VercelAuth,
  resources: readonly Resource[],
): PinnedArgs {
  if (UNBOUND_TOOLS.has(tool)) throw new ExecutorRefusal(unboundToolDenial(tool));
  if (!isClassifiedTool(tool) || vercelToolByName(tool) === undefined) {
    throw new ExecutorRefusal(`unknown vercel tool '${tool}'.`);
  }
  // Vercel's MCP server answers 401 to a project token : only the reads the
  // REST API serves run (`rest-reads.ts`).
  if (
    auth.mode === 'project' &&
    !isCustomTool(tool) &&
    !REST_READ_TOOLS.has(tool) &&
    tool !== TOOL.webFetchVercelUrl
  ) {
    throw new ExecutorRefusal(projectModeRefusal(tool, auth.projectId));
  }
  if (auth.mode === 'project' && args.teamId !== undefined) {
    throw new ExecutorRefusal(
      `teamId : this account is scoped to the vercel project '${auth.projectId}' and Vercel infers its team — omit the argument.`,
    );
  }
  if (auth.mode === 'team' && args.teamId !== undefined && args.teamId !== auth.teamId) {
    throw new ExecutorRefusal(
      `teamId is fixed by the account ('${auth.teamId}') : the value given is not the team of this account — omit the argument.`,
    );
  }
  const read = readVercelCall(tool, args, resources);
  if ('denied' in read) throw new ExecutorRefusal(read.denied);
  if (auth.mode === 'project' && read.project !== null && read.project !== auth.projectId) {
    throw new ExecutorRefusal(
      `vercel project '${read.project}' is not the project this account is scoped to ('${auth.projectId}').`,
    );
  }
  // Everything else is forwarded as given : only what the tool declares may be there.
  const undeclared = undeclaredArgument(tool, args);
  if (undeclared !== null) throw new ExecutorRefusal(undeclared);

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (key !== 'teamId' && key !== 'projectId') out[key] = value;
  }
  if (toolAcceptsArgument(tool, 'teamId')) {
    // A project token names no team : every request of that account is REST.
    if (auth.mode === 'team') out.teamId = auth.teamId;
  } else if (!Object.hasOwn(TEAMLESS_UPSTREAM_TOOLS, tool)) {
    throw new ExecutorRefusal(
      `${tool}: the upstream tool cannot carry the team of this account and has not been reviewed — refused.`,
    );
  }
  if (read.project !== null && !isAccountTool(tool) && toolAcceptsArgument(tool, 'projectId')) {
    out.projectId = read.project;
  }
  // The environments `parts` judged, in Vercel's words, always sent : an absent or empty
  // `target` goes out as all three, never left to the API's default.
  if (tool === TOOL.upsertEnvVar && read.envs !== null) {
    out.target = read.envs.map((env) => ENVIRONMENT_NAME[env]);
  }
  return { args: out, projectRef: read.project, deployments: read.deployments };
}

// ─────────────────────────────────────────────────────────────────────────────
// Deployment binding : the deployment a call names belongs to the mission project
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolve a deployment through the REST API **under the pinned team** and
 * return the lookup's answer, after checking it belongs to `projectRef`. Throws an
 * `ExecutorRefusal` (a refusal the agent reads) when the team cannot see it
 * (403 or 404 on the lookup), when the answer does not name its project, or
 * when the project is another one.
 *
 * A 403 here is about the deployment the caller named, not about the token :
 * it is a refusal, not an upstream failure. A 401, a 5xx or a network failure
 * of the lookup is the service's and is thrown unchanged.
 */
async function verifiedDeployment(
  call: VercelCall,
  key: string,
  projectRef: string,
): Promise<VerifiedDeployment> {
  const unverified = `deployment '${key}' could not be verified as a deployment of vercel project '${projectRef}' in the team of this account`;
  let body: unknown;
  try {
    // Read field by field below : a lookup that does not name its project is a refusal.
    body = await rest(
      call,
      'GET',
      `/v13/deployments/${encodeURIComponent(key)}`,
      teamQuery(call),
      anyJson,
    );
  } catch (e) {
    // 403 / 404 : the team of this account cannot see that deployment. Any
    // other failure (401, 5xx, the network) is the service's and is thrown as is.
    const hidden =
      (e instanceof UpstreamAuthError && e.upstreamStatus === HTTP_FORBIDDEN) ||
      (e instanceof UpstreamHttpError && e.status === HTTP_NOT_FOUND);
    if (!hidden) throw e;
    throw new ExecutorRefusal(`${unverified} : ${e.message}`);
  }
  if (!isRecord(body) || typeof body.id !== 'string' || typeof body.projectId !== 'string') {
    throw new ExecutorRefusal(`${unverified} : the lookup did not name its project.`);
  }
  // A project token's team is Vercel's to infer : the project check below binds it.
  if (call.teamId !== null && body.ownerId !== undefined && body.ownerId !== call.teamId) {
    throw new ExecutorRefusal(`${unverified} : it is owned by another team.`);
  }
  if (body.projectId !== projectRef) {
    throw new ExecutorRefusal(
      `deployment '${key}' does not belong to vercel project '${projectRef}' of this mission.`,
    );
  }
  return { ...body, id: body.id };
}

/** A deployment lookup's answer, its `id` read as a string. */
type VerifiedDeployment = Readonly<Record<string, unknown>> & { readonly id: string };

/** The arguments to send, and the deployments verified on the way. */
interface BoundArgs {
  readonly args: Record<string, unknown>;
  readonly deployments: readonly VerifiedDeployment[];
}

/**
 * For a rewrapped tool, verify every deployment argument its schema declares
 * and rewrite it : the verified deployment id for `idOrUrl` / `deploymentId`,
 * the normalised URL for `url`. The arguments were read by `readVercelCall`
 * (`readDeploymentTargets`, schema-driven, so a tool added upstream with one
 * of these arguments is bound without a code change) : what it denied was
 * refused by `pinArgs`, before the first lookup, at no network cost.
 */
async function bindDeployments(
  call: VercelCall,
  tool: string,
  pinned: PinnedArgs,
): Promise<BoundArgs> {
  const out: Record<string, unknown> = { ...pinned.args };
  const { deployments: targets, projectRef } = pinned;
  if (targets.length === 0) return { args: out, deployments: [] };
  if (projectRef === null) {
    throw new ExecutorRefusal(
      `${tool}: a deployment cannot be verified without a project of this mission.`,
    );
  }
  const deployments: VerifiedDeployment[] = [];
  for (const target of targets) {
    const deployment = await verifiedDeployment(call, target.key, projectRef);
    deployments.push(deployment);
    out[target.arg] = target.href ?? deployment.id;
  }
  return { args: out, deployments };
}

// ─────────────────────────────────────────────────────────────────────────────
// The rewrapped reads served by the REST API, in both modes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A rewrapped read served without Vercel's MCP server (`rest-reads.ts`),
 * under the account's team (`teamQuery`, none for a project token).
 * `pinArgs` wrote the project ; `bindDeployments` verified the deployment,
 * whose lookup is `get_deployment`'s answer.
 */
async function executeRestRead(
  call: VercelCall,
  tool: string,
  bound: BoundArgs,
  resources: readonly Resource[],
): Promise<unknown> {
  const { args, deployments } = bound;
  if (tool === TOOL.listProjects) return missionProjects(resources);
  if (tool === TOOL.getDeployment || tool === TOOL.getDeploymentBuildLogs) {
    const deployment = deployments[0];
    if (deployment === undefined) throw new ExecutorRefusal(`${tool}: idOrUrl is required.`);
    if (tool === TOOL.getDeployment) return deployment;
    const id = pathIdent(deployment.id);
    if (id === null) throw new ExecutorRefusal(`${tool}: the deployment id is not readable.`);
    const events = await rest(
      call,
      'GET',
      `/v3/deployments/${id}/events`,
      { ...buildLogsQuery(args), ...teamQuery(call) },
      anyJson,
    );
    return shapeBuildLogs(id, events);
  }
  const project = pathIdent(args.projectId);
  if (project === null) throw new ExecutorRefusal(`${tool}: projectId is required.`);
  if (tool === TOOL.getProject) {
    return rest(call, 'GET', `/v9/projects/${project}`, teamQuery(call), anyJson);
  }
  if (tool === TOOL.listDeployments) {
    const query = { ...listDeploymentsQuery(project, args), ...teamQuery(call) };
    return rest(call, 'GET', '/v6/deployments', query, anyJson);
  }
  throw new ExecutorRefusal(`${tool}: not served through the REST API.`);
}

/**
 * `web_fetch_vercel_url` of a project-scoped account (`preview-fetch.ts`) :
 * `bindDeployments` verified the URL's host as a deployment of the project,
 * the project's automation bypass secret is read, then the page is fetched.
 */
async function executeProjectFetch(
  call: VercelCall,
  bound: BoundArgs,
  projectId: string,
): Promise<PreviewPage> {
  const href = bound.args.url;
  if (typeof href !== 'string' || bound.deployments.length === 0) {
    throw new ExecutorRefusal(`${TOOL.webFetchVercelUrl}: url is required.`);
  }
  const url = previewRequestUrl(href);
  const project = await rest(call, 'GET', `/v9/projects/${projectId}`, {}, anyJson);
  return fetchPreview(call.io, url, automationBypassSecret(project));
}

// ─────────────────────────────────────────────────────────────────────────────
// REST API (custom tools, discovery)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A custom tool's request : Vercel's answer is shown to the agent as it is.
 * An answer without content (a `DELETE`, a 204) has always read `{}`.
 */
async function customRest(
  call: VercelCall,
  method: RestMethod,
  path: string,
  query: Readonly<Record<string, string>>,
  body?: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  return (await rest(call, method, path, query, anyJson, body)) ?? {};
}

function pickDefined<T extends Record<string, unknown>>(
  args: T,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (k in args) out[k] = args[k];
  }
  return out;
}

const PROJECT_SETTINGS_FIELDS = [
  'rootDirectory',
  'framework',
  'buildCommand',
  'devCommand',
  'installCommand',
  'outputDirectory',
  'nodeVersion',
] as const;

const ENV_VAR_FIELDS = ['key', 'value', 'target', 'type', 'gitBranch', 'comment'] as const;
const ADD_DOMAIN_FIELDS = [
  'name',
  'gitBranch',
  'redirect',
  'redirectStatusCode',
  'customEnvironmentId',
] as const;

async function executeCustom(
  call: VercelCall,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  // `pinArgs` wrote the project the classifier resolved ; the team is the credential's.
  // Every identifier below went through the classifier's own grammar
  // (`pathIdent`, `domainName`) : one path segment each, interpolated as it is.
  const project = pathIdent(args.projectId);
  if (project === null) {
    throw new ExecutorRefusal(`Vercel custom tool ${tool}: projectId is required.`);
  }
  const query = teamQuery(call);

  if (tool === TOOL.updateProjectSettings) {
    const body = pickDefined(args, PROJECT_SETTINGS_FIELDS);
    return customRest(call, 'PATCH', `/v9/projects/${project}`, query, body);
  }
  if (tool === TOOL.disconnectGit) {
    // Vercel answers with the project object (env values, deploy-hook URLs) :
    // it is read, then dropped, never shown to the agent.
    await customRest(call, 'DELETE', `/v9/projects/${project}/link`, query);
    return { ok: true, projectId: project };
  }
  if (tool === TOOL.upsertEnvVar) {
    query.upsert = 'true';
    const body = pickDefined(args, ENV_VAR_FIELDS);
    return customRest(call, 'POST', `/v10/projects/${project}/env`, query, body);
  }
  if (tool === TOOL.listEnvVars) {
    // `decrypt=true` is the plaintext read (`read-env-var-plaintext`,
    // `data: secret`) : the answer is the point. Without it, the risk is the
    // keys only, and `plain` vars would come back in clear : redact.
    if (args.decrypt === true) {
      query.decrypt = 'true';
      return customRest(call, 'GET', `/v10/projects/${project}/env`, query);
    }
    return redactEncryptedEnvListing(
      await customRest(call, 'GET', `/v10/projects/${project}/env`, query),
    );
  }
  if (tool === TOOL.deleteEnvVar) {
    if (args.id === undefined) {
      throw new ExecutorRefusal(`Vercel custom tool ${tool}: id is required.`);
    }
    const envVarId = pathIdent(args.id);
    if (envVarId === null) throw new ExecutorRefusal(MALFORMED_ENV_VAR_ID);
    return customRest(call, 'DELETE', `/v9/projects/${project}/env/${envVarId}`, query);
  }
  if (tool === TOOL.listProjectDomains) {
    return customRest(call, 'GET', `/v9/projects/${project}/domains`, query);
  }
  if (tool === TOOL.addProjectDomain) {
    if (args.name === undefined) {
      throw new ExecutorRefusal(`Vercel custom tool ${tool}: name is required.`);
    }
    if (domainName(args.name) === null) throw new ExecutorRefusal(MALFORMED_DOMAIN_NAME);
    const body = pickDefined(args, ADD_DOMAIN_FIELDS);
    return customRest(call, 'POST', `/v10/projects/${project}/domains`, query, body);
  }
  if (tool === TOOL.verifyProjectDomain || tool === TOOL.removeProjectDomain) {
    if (args.domain === undefined) {
      throw new ExecutorRefusal(`Vercel custom tool ${tool}: domain is required.`);
    }
    // A domain is dotted : `domainName` rules out dot-only values and
    // separators, which is what keeps it one path segment ; every character
    // of the grammar (`*` of a wildcard domain included) is literal in a path.
    const domain = domainName(args.domain);
    if (domain === null) throw new ExecutorRefusal(MALFORMED_DOMAIN);
    const path = `/v9/projects/${project}/domains/${domain}`;
    return tool === TOOL.verifyProjectDomain
      ? customRest(call, 'POST', `${path}/verify`, query, {})
      : customRest(call, 'DELETE', path, query);
  }

  // ─── Firewall / WAF tools ───────────────────────────────────────────────

  if (tool === TOOL.getFirewallConfig) {
    query.projectId = project;
    try {
      return await customRest(call, 'GET', '/v1/security/firewall/config/active', query);
    } catch (e) {
      // A project whose firewall was never configured has no active config :
      // Vercel answers 404 "Config not found", which is an answer, not a failure.
      const absent =
        e instanceof UpstreamHttpError &&
        e.status === HTTP_NOT_FOUND &&
        e.message.includes(FIREWALL_CONFIG_NOT_FOUND);
      if (!absent) throw e;
      return {
        projectId: project,
        active: null,
        note: 'No firewall configuration exists for this project (Vercel: "Config not found"): no custom rule, IP block or managed ruleset is set.',
      };
    }
  }
  if (tool === TOOL.toggleFirewall) {
    if (typeof args.enabled !== 'boolean') {
      throw new ExecutorRefusal(`Vercel custom tool ${tool}: enabled (boolean) is required.`);
    }
    query.projectId = project;
    return customRest(call, 'PATCH', '/v1/security/firewall/config', query, {
      action: 'firewallEnabled',
      value: args.enabled,
    });
  }
  if (tool === TOOL.upsertFirewallRule) {
    if (typeof args.name !== 'string') {
      throw new ExecutorRefusal(`Vercel custom tool ${tool}: name is required.`);
    }
    query.projectId = project;
    const ruleValue = pickDefined(args, [
      'name',
      'description',
      'active',
      'conditionGroup',
      'action',
    ]);
    const ruleId = typeof args.ruleId === 'string' ? args.ruleId : null;
    const body: Record<string, unknown> = ruleId
      ? { action: 'rules.update', id: ruleId, value: ruleValue }
      : { action: 'rules.insert', value: ruleValue };
    return customRest(call, 'PATCH', '/v1/security/firewall/config', query, body);
  }
  if (tool === TOOL.removeFirewallRule) {
    const ruleId = typeof args.ruleId === 'string' ? args.ruleId : '';
    if (!ruleId) throw new ExecutorRefusal(`Vercel custom tool ${tool}: ruleId is required.`);
    query.projectId = project;
    return customRest(call, 'PATCH', '/v1/security/firewall/config', query, {
      action: 'rules.remove',
      id: ruleId,
    });
  }
  if (tool === TOOL.manageIpBlocking) {
    const operation = typeof args.operation === 'string' ? args.operation : '';
    if (operation !== 'insert' && operation !== 'remove') {
      throw new ExecutorRefusal(
        `Vercel custom tool ${tool}: operation must be 'insert' or 'remove'.`,
      );
    }
    query.projectId = project;
    if (operation === 'insert') {
      if (typeof args.ip !== 'string' || !args.ip) {
        throw new ExecutorRefusal(`Vercel custom tool ${tool}: ip is required for insert.`);
      }
      const value = pickDefined(args, ['hostname', 'ip', 'action', 'notes']);
      return customRest(call, 'PATCH', '/v1/security/firewall/config', query, {
        action: 'ip.insert',
        value,
      });
    }
    const ipRuleId = typeof args.id === 'string' ? args.id : '';
    if (!ipRuleId) {
      throw new ExecutorRefusal(`Vercel custom tool ${tool}: id is required for remove.`);
    }
    return customRest(call, 'PATCH', '/v1/security/firewall/config', query, {
      action: 'ip.remove',
      id: ipRuleId,
    });
  }

  throw new ExecutorRefusal(`Vercel custom tool not implemented: ${tool}`);
}
