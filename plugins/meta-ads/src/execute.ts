/**
 * Upstream calls of the `meta-ads` service.
 *
 * Spec     : docs/spec/meta-ads.md §7 ; docs/spec/vaubaan-gateway.md §2.4.
 * Handbook : docs/handbook/services/meta-ads.md.
 *
 * Every request goes to the Graph API with the System User token in the
 * `Authorization` header, never in a URL the plugin builds. An object named
 * by id is read first and the call declined unless it belongs to the named
 * ad account. Every answer loses its paging links (Meta writes the token into
 * them) and is scrubbed of the token's value before the agent reads it.
 */

import {
  UpstreamAuthError,
  UpstreamHttpError,
  UpstreamProtocolError,
  anyJson,
  expectCredentialKind,
  httpJson,
  isList,
  isRecord,
  jsonResult,
  refusalResult,
  type AccountContext,
  type DiscoveredResources,
  type ExecuteContext,
  type Guard,
  type McpToolResult,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { readCall, type GraphRequest } from './call.ts';
import { GRAPH_API_BASE, SERVICE_ID, TOKEN_FIELD } from './identity.ts';
import { CEILINGS, ceilingOf, currencyOf } from './money.ts';
import { AD_ACCOUNT_TYPE, BUSINESS_TYPE } from './parts.ts';

/** What replaces the token wherever an answer would carry it. */
export const TOKEN_WITHHELD = '[withheld]';

export async function executeMetaAds(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  const call = readCall(tool, args, ctx.resources);
  if ('denied' in call) return refusalResult(call.denied);
  if (call.request === null) {
    return jsonResult({ ad_accounts: missionAccounts(ctx.resources) });
  }
  if (call.owned !== undefined) {
    const object = await request(ctx, 'GET', `/${call.owned}?fields=account_id`, isRecord);
    if (String(object.account_id ?? '') !== call.account) {
      return refusalResult(
        `${call.owned} does not belong to ad account ${call.account ?? ''}: it is not acted on`,
      );
    }
  }
  const answer = await send(ctx, call.request);
  return jsonResult(withholdToken(answer ?? { done: true }, tokenOf(ctx)));
}

/** The mission's ad accounts with the ceilings their owner set, from the resources. */
export function missionAccounts(resources: readonly Resource[]) {
  return resources
    .filter((r) => r.service === SERVICE_ID && (r.type ?? AD_ACCOUNT_TYPE) === AD_ACCOUNT_TYPE)
    .map((r) => ({
      ad_account: r.ref,
      name: r.displayName,
      currency: currencyOf(r),
      max_daily_budget: ceilingOf(r, CEILINGS.dailyBudget),
      max_bid: ceilingOf(r, CEILINGS.bid),
    }));
}

/**
 * An answer without its `paging.next` / `paging.previous` links, and with
 * every occurrence of the token replaced, at any depth.
 */
export function withholdToken(value: unknown, token: string): unknown {
  if (typeof value === 'string')
    return token.length > 0 ? value.split(token).join(TOKEN_WITHHELD) : value;
  if (Array.isArray(value)) return value.map((v) => withholdToken(v, token));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'paging' && isRecord(inner)) {
      out.paging = withholdToken(
        Object.fromEntries(Object.entries(inner).filter(([k]) => k !== 'next' && k !== 'previous')),
        token,
      );
    } else {
      out[key] = withholdToken(inner, token);
    }
  }
  return out;
}

/**
 * One resource per ad account the system user was assigned, with its
 * currency and empty ceilings the owner fills (`["50"]`, major units). One page
 * of 100 is read: when Meta names a next page, the list is flagged as cut
 * (`truncated`), so no ad account past it is taken for gone.
 */
export async function discoverMetaAdsResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const me = await request(ctx, 'GET', '/me?fields=id,name', isRecord);
  const id = typeof me.id === 'string' && /^[0-9]{1,25}$/.test(me.id) ? me.id : null;
  if (id === null) throw new UpstreamProtocolError(`${SERVICE_ID}: /me names no system user id`);
  const answer = await request(
    ctx,
    'GET',
    `/${id}/assigned_ad_accounts?fields=account_id,name,currency&limit=100`,
    isRecord,
  );
  // SDK 6: the root first, the business of the system user, known by the system user's id.
  const root: Resource = {
    service: SERVICE_ID,
    ref: id,
    type: BUSINESS_TYPE,
    displayName: typeof me.name === 'string' && me.name !== '' ? me.name : id,
  };
  const accounts = (isList(answer.data) ? answer.data : []).flatMap((account): Resource[] => {
    if (
      !isRecord(account) ||
      typeof account.account_id !== 'string' ||
      !/^[1-9][0-9]{0,24}$/.test(account.account_id)
    ) {
      return [];
    }
    return [
      {
        service: SERVICE_ID,
        ref: account.account_id,
        type: AD_ACCOUNT_TYPE,
        parent: id,
        displayName:
          typeof account.name === 'string' && account.name !== ''
            ? account.name
            : account.account_id,
        metadata: {
          currency: typeof account.currency === 'string' ? account.currency : null,
          [CEILINGS.dailyBudget]: [],
          [CEILINGS.bid]: [],
        },
      },
    ];
  });
  const resources = [root, ...accounts];
  const cut = isRecord(answer.paging) && typeof answer.paging.next === 'string';
  return cut ? { resources, truncated: true } : resources;
}

function send(ctx: AccountContext, req: GraphRequest): Promise<unknown> {
  const query = req.query
    ? Object.entries(req.query)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  const path = `${req.path}${query ? `?${query}` : ''}`;
  return request(
    ctx,
    req.method,
    path,
    anyJson,
    req.form ? new URLSearchParams(req.form) : undefined,
  );
}

function tokenOf(ctx: AccountContext): string {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const token = secret.fields[TOKEN_FIELD];
  if (!token) throw new Error(`${SERVICE_ID}: the credential has no '${TOKEN_FIELD}' field`);
  return token;
}

/** Meta's code of an invalid or expired token (OAuthException), answered with a 400. */
const INVALID_TOKEN = /"code"\s*:\s*190\b/;

/**
 * One call to the Graph API with the account's token ; a failure is thrown,
 * typed. Meta answers an invalid token 400 with code 190 : it is thrown as a
 * 401, so the host marks the account expired.
 */
export async function request<T>(
  ctx: AccountContext,
  method: string,
  path: string,
  guard: Guard<T>,
  body?: URLSearchParams,
): Promise<T> {
  const token = tokenOf(ctx);
  try {
    return await httpJson(
      ctx,
      {
        url: `${GRAPH_API_BASE}${path}`,
        method,
        headers: { authorization: `Bearer ${token}` },
        ...(body !== undefined ? { rawBody: body } : {}),
        what: `Meta ${method} ${path.split('?')[0]}`,
      },
      guard,
    );
  } catch (error) {
    if (error instanceof UpstreamHttpError && INVALID_TOKEN.test(error.message)) {
      throw new UpstreamAuthError(error.message, 401);
    }
    throw error;
  }
}
