/**
 * Upstream calls of the `mux` service.
 *
 * Spec     : docs/spec/mux.md §4, §7 ; docs/spec/vaubaan-gateway.md §2.4.
 * Handbook : docs/handbook/services/mux.md.
 *
 * Every request goes through the SDK's `httpJson` to `https://api.mux.com`,
 * with the access token over HTTP Basic auth. The path and every identifier
 * in it come from `readCall`, which `classify` ran on the same arguments.
 * Every answer goes through `withholdStreamKeys` before the agent reads it.
 */

import {
  UpstreamProtocolError,
  anyJson,
  expectCredentialKind,
  httpJson,
  isRecord,
  jsonResult,
  pathIdent,
  refusalResult,
  type AccountContext,
  type ExecuteContext,
  type Guard,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readCall, type MuxRequest } from './call.ts';
import { MUX_API_BASE, SERVICE_ID, TOKEN_ID_FIELD, TOKEN_SECRET_FIELD } from './identity.ts';
import { ENVIRONMENT_TYPE } from './parts.ts';

/** What replaces a stream key in every answer. */
export const STREAM_KEY_WITHHELD = '[withheld: read the stream key in the Mux dashboard]';

export async function executeMux(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  const call = readCall(tool, args, ctx.resources);
  if ('denied' in call) return refusalResult(call.denied);
  const { method, path, query, body } = call.request;
  const answer = await request(ctx, method, `${path}${queryOf(query)}`, anyJson, body);
  return jsonResult(withholdStreamKeys(answer ?? { done: true }));
}

/**
 * Every `stream_key` field, at any depth, replaced : the secret that lets
 * anyone broadcast as the product never reaches the agent (spec §4).
 */
export function withholdStreamKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withholdStreamKeys);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      key === 'stream_key' ? STREAM_KEY_WITHHELD : withholdStreamKeys(inner),
    ]),
  );
}

/** `?name=value&…`, an array as repeated `name[]=` pairs (Mux's array query syntax). */
export function queryOf(query: MuxRequest['query']): string {
  if (query === undefined) return '';
  const parts: string[] = [];
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const values = Array.isArray(value) ? value : [value];
    const key = Array.isArray(value) ? `${name}[]` : name;
    for (const v of values)
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

/** What `GET /system/v1/whoami` says of a token ; every token may ask it. */
export interface Whoami {
  readonly environmentId: string;
  readonly environmentName: string;
  readonly environmentType: string;
  readonly organizationName: string;
  readonly permissions: readonly string[];
}

export async function whoami(ctx: AccountContext): Promise<Whoami> {
  const answer = await request(ctx, 'GET', '/system/v1/whoami', isRecord);
  const data = isRecord(answer.data) ? answer.data : {};
  const text = (key: string): string => (typeof data[key] === 'string' ? data[key] : '');
  const environmentId = text('environment_id');
  if (pathIdent(environmentId) === null) {
    throw new UpstreamProtocolError(`${SERVICE_ID}: whoami names no usable environment id`);
  }
  return {
    environmentId,
    environmentName: text('environment_name') || environmentId,
    environmentType: text('environment_type'),
    organizationName: text('organization_name'),
    permissions: Array.isArray(data.permissions)
      ? data.permissions.filter((p): p is string => typeof p === 'string')
      : [],
  };
}

/** The one resource of an account : the environment its token works in. */
export async function discoverMuxResources(ctx: AccountContext): Promise<readonly Resource[]> {
  const me = await whoami(ctx);
  return [
    {
      service: SERVICE_ID,
      ref: me.environmentId,
      // SDK 6: the environment is the root, the account itself (`resource-types.ts`).
      type: ENVIRONMENT_TYPE,
      displayName: me.environmentName,
      metadata: { environmentType: me.environmentType },
    },
  ];
}

/** One call to Mux with the account's token ; a failure is thrown, typed (`httpJson`). */
export async function request<T>(
  ctx: AccountContext,
  method: string,
  path: string,
  guard: Guard<T>,
  body?: unknown,
): Promise<T> {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const id = secret.fields[TOKEN_ID_FIELD];
  const key = secret.fields[TOKEN_SECRET_FIELD];
  if (!id || !key) {
    throw new Error(
      `${SERVICE_ID}: the credential lacks '${TOKEN_ID_FIELD}' or '${TOKEN_SECRET_FIELD}'`,
    );
  }
  return httpJson(
    ctx,
    {
      url: `${MUX_API_BASE}${path}`,
      method,
      headers: { authorization: `Basic ${Buffer.from(`${id}:${key}`).toString('base64')}` },
      ...(body !== undefined ? { body } : {}),
      what: `Mux ${method} ${path.split('?')[0]}`,
    },
    guard,
  );
}
