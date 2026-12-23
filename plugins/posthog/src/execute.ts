/**
 * Upstream calls of the `posthog` service.
 *
 * Spec     : docs/spec/posthog.md §7 ; docs/spec/vaubaan-gateway.md §2.4.
 * ADR      : docs/decisions/posthog-tools-from-the-rest-api.md.
 * Handbook : docs/handbook/services/posthog.md.
 *
 * Every request goes through the SDK's `httpJson` to the private API host of
 * the account's region, `/api/projects/<project>/…`, with the personal API key
 * as a Bearer. The project and every identifier in the path come from
 * `readCall`, which `parts` ran on the same arguments ; the body is built
 * field by field there. A failed status is thrown typed (401 / 403
 * `UpstreamAuthError`, others `UpstreamHttpError`).
 */

import {
  UpstreamAuthError,
  UpstreamProtocolError,
  anyJson,
  expectCredentialKind,
  httpJson,
  isList,
  isRecord,
  jsonResult,
  queryString,
  refusalResult,
  type AccountContext,
  type DiscoveredResources,
  type ExecuteContext,
  type Guard,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { numericId, readCall } from './call.ts';
import { API_KEY_FIELD, REGION_FIELD, REGION_HOSTS, SERVICE_ID, type Region } from './identity.ts';
import { ACCOUNT_TYPE, PROJECT_TYPE } from './parts.ts';
import { ACCOUNT_ROOT_REF } from '@vaubaan/plugin-sdk';

/** At most this many organizations of the key's user are searched for projects. */
export const MAX_ORGANIZATIONS = 10;

/** At most this many projects are read per organization. */
export const MAX_PROJECTS_PER_ORGANIZATION = 100;

export async function executePosthog(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  // Declined here, before any request : a result the agent reads.
  const call = readCall(tool, args, ctx.resources);
  if ('denied' in call) return refusalResult(call.denied);
  const { method, path, query, body } = call.request;
  const url = `/api/projects/${call.project}${path}${query ? queryString(query) : ''}`;
  return jsonResult(await request(ctx, method, url, anyJson, body));
}

/**
 * One resource per project the key reaches. A key limited to some projects
 * names them itself (`scoped_teams` of `GET /api/personal_api_keys/@current/`,
 * which any personal key may read) : PostHog refuses such a key every
 * organization-level route, the project list included (`APIScopePermission`,
 * "API keys with scoped projects are only supported on project-based
 * endpoints"), so their names come from the user's current organization
 * (`GET /api/users/@me/`), else the id stands for the name. Any other key :
 * the organizations of the key's user, then the projects of each
 * (`GET /api/organizations/<id>/projects/`) ; an organization the key may not
 * read (a key limited to another organization) is passed over.
 *
 * A list cut by a cap while PostHog holds more (more organizations than `MAX_ORGANIZATIONS`, a
 * project page with a `next` link, more limited projects than `MAX_PROJECTS_PER_ORGANIZATION`)
 * is flagged (`truncated`): the host then marks none it did not see as gone.
 */
/** SDK 6: discovery lists the root, the account itself, then each project under it. */
const ROOT: Resource = {
  service: SERVICE_ID,
  ref: ACCOUNT_ROOT_REF,
  type: ACCOUNT_TYPE,
  displayName: 'PostHog account',
};

function projectResource(ref: string, displayName: string): Resource {
  return { service: SERVICE_ID, ref, type: PROJECT_TYPE, parent: ACCOUNT_ROOT_REF, displayName };
}

export async function discoverPosthogResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const key = await request(ctx, 'GET', '/api/personal_api_keys/@current/', isRecord);
  const me = await request(ctx, 'GET', '/api/users/@me/', isRecord);
  const limitedTo = isList(key.scoped_teams) ? key.scoped_teams : [];
  if (limitedTo.length > 0) {
    const listed = [ROOT, ...projectsOfLimitedKey(limitedTo, me)];
    return limitedTo.length > MAX_PROJECTS_PER_ORGANIZATION
      ? { resources: listed, truncated: true }
      : listed;
  }
  const all = (isList(me.organizations) ? me.organizations : [])
    .map((o) => (isRecord(o) && typeof o.id === 'string' ? o.id : null))
    .filter((id): id is string => id !== null && /^[0-9a-f-]{36}$/i.test(id));
  let cut = all.length > MAX_ORGANIZATIONS;
  const resources: Resource[] = [ROOT];
  for (const organization of all.slice(0, MAX_ORGANIZATIONS)) {
    let page: Readonly<Record<string, unknown>>;
    try {
      page = await request(
        ctx,
        'GET',
        `/api/organizations/${organization}/projects/?limit=${MAX_PROJECTS_PER_ORGANIZATION}`,
        isRecord,
      );
    } catch (error) {
      if (isForbidden(error)) continue;
      throw error;
    }
    for (const project of isList(page.results) ? page.results : []) {
      if (!isRecord(project)) continue;
      const ref = numericId(project.id);
      if (ref === null) {
        throw new UpstreamProtocolError(`${SERVICE_ID}: a project id is not numeric`);
      }
      const name = typeof project.name === 'string' && project.name !== '' ? project.name : ref;
      resources.push(projectResource(ref, name));
    }
    if (typeof page.next === 'string' && page.next !== '') cut = true;
  }
  return cut ? { resources, truncated: true } : resources;
}

/** The projects a key limited to some names, with their names from the user's current organization. */
function projectsOfLimitedKey(
  limitedTo: readonly unknown[],
  me: Readonly<Record<string, unknown>>,
): Resource[] {
  const names = new Map<string, string>();
  const organization = isRecord(me.organization) ? me.organization : {};
  for (const team of isList(organization.teams) ? organization.teams : []) {
    if (!isRecord(team)) continue;
    const ref = numericId(team.id);
    if (ref !== null && typeof team.name === 'string' && team.name !== '') {
      names.set(ref, team.name);
    }
  }
  return limitedTo.slice(0, MAX_PROJECTS_PER_ORGANIZATION).map((id) => {
    const ref = numericId(id);
    if (ref === null) {
      throw new UpstreamProtocolError(
        `${SERVICE_ID}: a project the key is limited to is not numeric`,
      );
    }
    return projectResource(ref, names.get(ref) ?? ref);
  });
}

function isForbidden(error: unknown): boolean {
  return error instanceof UpstreamAuthError && error.upstreamStatus === 403;
}

/** The region of the account's credential : `us` or `eu`. */
export function regionOf(ctx: AccountContext): Region {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const region = secret.fields[REGION_FIELD]?.trim().toLowerCase();
  if (region !== 'us' && region !== 'eu') {
    throw new Error(`${SERVICE_ID}: the credential's region is neither 'us' nor 'eu'`);
  }
  return region;
}

/**
 * One call to the account's region with its key, its answer read through
 * `guard` ; a failure is thrown, typed (`httpJson`).
 */
export async function request<T>(
  ctx: AccountContext,
  method: string,
  path: string,
  guard: Guard<T>,
  body?: unknown,
): Promise<T> {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const apiKey = secret.fields[API_KEY_FIELD];
  if (!apiKey) throw new Error(`${SERVICE_ID}: the credential has no '${API_KEY_FIELD}' field`);
  return httpJson(
    ctx,
    {
      url: `${REGION_HOSTS[regionOf(ctx)]}${path}`,
      method,
      headers: { authorization: `Bearer ${apiKey}` },
      ...(body !== undefined ? { body } : {}),
      what: `PostHog ${method} ${path.split('?')[0]}`,
    },
    guard,
  );
}
