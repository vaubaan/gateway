/**
 * The names of a member's Entra ID groups, read from Microsoft Graph at sign-in
 * (intent "See my directory's teams by their names"; handbook authentication, "Entra ID
 * group names").
 *
 * Entra ID's `groups` claim carries object ids. With the access token the sign-in
 * already gets for `openid profile email` (a Microsoft Graph token carrying the delegated
 * permissions the tenant consented to for the app, User.Read on every new registration),
 * the gateway asks Graph for the groups the person belongs to:
 *
 *   GET https://graph.microsoft.com/v1.0/me/transitiveMemberOf/microsoft.graph.group
 *       ?$select=id,displayName&$top=999&$count=true      ConsistencyLevel: eventual
 *
 * (the OData cast needs both the header and `$count`). With User.Read alone Graph may
 * return the groups with a `null` displayName ("limited information"); with
 * GroupMember.Read.All, which needs an administrator's consent, it names them.
 *
 * Never fatal: no token, a refusal, an error or a timeout is a warning, and the sign-in
 * goes on. A refusal (401, 403) is an answer: the groups whose name is unknown become
 * `not-readable`. A timeout or an error of Graph's own writes nothing: the last name read
 * stays. The token is used for these requests only: never logged, never kept.
 */
import { errorMessage } from '../config/errors';
import type { DirectoryNamesRead } from '../store/types';
import type { CustomFetch } from './relying-party';
import { isRecord } from '@vaubaan/shared';

export const GRAPH_GROUPS_URL =
  'https://graph.microsoft.com/v1.0/me/transitiveMemberOf/microsoft.graph.group' +
  '?$select=id,displayName&$top=999&$count=true';
/** Only Graph is ever sent the token: a `@odata.nextLink` elsewhere is not followed. */
const GRAPH_ORIGIN = 'https://graph.microsoft.com';
/** Pages of 999 groups: past 20, the person's groups are not read further. */
export const GRAPH_MAX_PAGES = 20;
/** A sign-in waits this long for Graph, per page. */
export const GRAPH_TIMEOUT_MS = 4_000;

export interface EntraGroupNames {
  /** What Graph said; absent when it never answered (the last names read stay). */
  readonly read?: DirectoryNamesRead;
  /** For the server log, never the token. */
  readonly warnings: readonly string[];
}

/** Reads the names of the person's groups; never throws. */
export async function readEntraGroupNames(
  accessToken: string | undefined,
  fetchImpl: CustomFetch,
): Promise<EntraGroupNames> {
  if (!accessToken) {
    return { warnings: ['Entra ID group names not read: the sign-in gave no access token'] };
  }
  const names = new Map<string, string | null>();
  let next: string | null = GRAPH_GROUPS_URL;
  for (let page = 0; next !== null; page++) {
    if (page === GRAPH_MAX_PAGES) {
      return {
        read: { kind: 'answered', names },
        warnings: [`Entra ID group names: more than ${GRAPH_MAX_PAGES} pages, the rest not read`],
      };
    }
    let response: Response;
    try {
      response = await fetchImpl(next, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
          consistencylevel: 'eventual',
        },
        body: undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
      });
    } catch (err) {
      return { warnings: [`Entra ID group names not read: ${errorMessage(err)}`] };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        read: { kind: 'refused' },
        warnings: [
          `Entra ID group names not readable: Microsoft Graph answered ${response.status} ` +
            '(the app registration lacks User.Read, or the tenant has not consented to it)',
        ],
      };
    }
    if (!response.ok) {
      return {
        warnings: [`Entra ID group names not read: Microsoft Graph answered ${response.status}`],
      };
    }
    const body: unknown = await response.json().catch(() => null);
    if (!isRecord(body) || !Array.isArray(body.value)) {
      return { warnings: ['Entra ID group names not read: Microsoft Graph answered no list'] };
    }
    for (const entry of body.value) {
      if (!isRecord(entry) || typeof entry.id !== 'string') continue;
      const name = typeof entry.displayName === 'string' ? entry.displayName.trim() : '';
      names.set(entry.id, name.length > 0 ? name : null);
    }
    next = nextPage(body['@odata.nextLink']);
  }
  return { read: { kind: 'answered', names }, warnings: [] };
}

function nextPage(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  const url = URL.parse(link);
  return url !== null && url.origin === GRAPH_ORIGIN ? url.href : null;
}
