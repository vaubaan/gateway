/**
 * One call to GitHub with the account's token, and the declines the executor answers
 * instead of an upstream failure. Every request goes through `httpJson` : failures are
 * thrown typed (401 / 403 `UpstreamAuthError`, other statuses `UpstreamHttpError`).
 */

import { anyJson, httpJson, isRecord, type AccountContext } from '@vaubaan/plugin-sdk';

import { GITHUB_API_BASE, HTTP_NOT_FOUND, githubApiHeaders } from './api.ts';
import { githubOrgTokenOf, statusOf } from './credential.ts';
import { SERVICE_ID } from './identity.ts';

/** A call the executor declines before or between requests : its sentence becomes the refusal. */
export class Decline extends Error {
  constructor(readonly sentence: string) {
    super(sentence);
    this.name = 'Decline';
  }
}

/** One request to `path` (below the API's origin) ; the answer as JSON, `null` when empty. */
export async function request(
  ctx: AccountContext,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  return httpJson(
    ctx,
    {
      url: `${GITHUB_API_BASE}${path}`,
      method,
      headers: githubApiHeaders(githubOrgTokenOf(ctx)),
      ...(body !== undefined ? { body } : {}),
      what: `${SERVICE_ID} ${method} ${path.split('?')[0] ?? path}`,
    },
    anyJson,
  );
}

/** A `GET` whose 404 means "none of that name" : the record, or `null`. */
export async function getOrNull(
  ctx: AccountContext,
  path: string,
): Promise<Record<string, unknown> | null> {
  try {
    const found = await request(ctx, 'GET', path);
    return isRecord(found) ? found : null;
  } catch (err) {
    if (statusOf(err) === HTTP_NOT_FOUND) return null;
    throw err;
  }
}

/** A query string from checked numbers ; empty when there is none. */
export function query(params: Readonly<Record<string, number | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}
