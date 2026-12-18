/**
 * One request to Vercel's REST API under the account's bearer, shared by the executor
 * (`execute.ts`) and discovery (`discovery.ts`).
 *
 * Spec : docs/spec/vaubaan-gateway.md §2.4 (the credential arrives decrypted in the context,
 *        is used for one call, never returned).
 */

import { httpJson, type Guard, type UpstreamIo } from '@vaubaan/plugin-sdk';

import type { VercelAuth } from './credential.ts';
import { VERCEL_API_BASE } from './identity.ts';

/** Lookup answers that mean "this team cannot see that deployment". */
export const HTTP_FORBIDDEN = 403;
export const HTTP_NOT_FOUND = 404;

/** What one upstream call needs : the context's `fetch` and signal, and the credential. */
export interface VercelCall {
  readonly io: UpstreamIo;
  readonly token: string;
  /** The account's team ; `null` for a token scoped to one project (Vercel infers it). */
  readonly teamId: string | null;
}

export function callOf(io: UpstreamIo, auth: VercelAuth): VercelCall {
  return { io, token: auth.token, teamId: auth.mode === 'team' ? auth.teamId : null };
}

/** The `teamId` query a REST request carries : the account's team, or none for a project token. */
export function teamQuery(call: VercelCall): Record<string, string> {
  return call.teamId === null ? {} : { teamId: call.teamId };
}

export type RestMethod = 'GET' | 'PATCH' | 'POST' | 'DELETE';

/** One request to the REST API under the account's bearer, its answer read through `guard`. */
export async function rest<T>(
  call: VercelCall,
  method: RestMethod,
  path: string,
  query: Readonly<Record<string, string>>,
  guard: Guard<T>,
  body?: Readonly<Record<string, unknown>>,
): Promise<T> {
  const qs = new URLSearchParams(query).toString();
  return httpJson(
    call.io,
    {
      url: `${VERCEL_API_BASE}${path}${qs ? `?${qs}` : ''}`,
      method,
      headers: { authorization: `Bearer ${call.token}` },
      ...(body !== undefined ? { body } : {}),
    },
    guard,
  );
}
