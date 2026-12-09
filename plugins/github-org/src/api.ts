/**
 * GitHub's REST address and the headers every call carries. Copied from the
 * GitHub plugin's `api.ts` (ADR github-projects-is-its-own-plugin, amendment
 * 2026-12-08) ; a change to one is made to every GitHub plugin.
 */

export const GITHUB_API_BASE = 'https://api.github.com';

/** Headers every call carries. Lower case, as `httpJson` writes its own `accept`. */
export const GITHUB_API_HEADERS = {
  accept: 'application/vnd.github+json',
  'user-agent': 'vaubaan-gateway',
  'x-github-api-version': '2022-11-28',
} as const;

/** The headers of a REST call made with the account's `token`. */
export function githubApiHeaders(token: string): Readonly<Record<string, string>> {
  return { ...GITHUB_API_HEADERS, authorization: `Bearer ${token}` };
}

export const HTTP_FORBIDDEN = 403;
export const HTTP_NOT_FOUND = 404;
