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
 * `readCall`, which `classify` ran on the same arguments ; the body is built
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
  type ExecuteContext,
  type Guard,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { numericId, readCall } from './call.ts';
import { API_KEY_FIELD, REGION_FIELD, REGION_HOSTS, SERVICE_ID, type Region } from './identity.ts';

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
 * One resource per project the key reaches : the organizations of the key's
 * user (`GET /api/users/@me/`), then the projects of each
 * (`GET /api/organizations/<id>/projects/`). An organization whose projects
 * the key may not read (a key limited to other projects) is passed over.
 */
export async function discoverPosthogResources(ctx: AccountContext): Promise<readonly Resource[]> {
  const me = await request(ctx, 'GET', '/api/users/@me/', isRecord);
  const organizations = (isList(me.organizations) ? me.organizations : [])
    .map((o) => (isRecord(o) && typeof o.id === 'string' ? o.id : null))
    .filter((id): id is string => id !== null && /^[0-9a-f-]{36}$/i.test(id))
    .slice(0, MAX_ORGANIZATIONS);
  const resources: Resource[] = [];
  for (const organization of organizations) {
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
      resources.push({ service: SERVICE_ID, ref, displayName: name });
    }
  }
  return resources;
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
