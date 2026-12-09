/**
 * Credential of the `github-org` service : a fine-grained personal access token pasted by
 * hand (`api-key`), whose resource owner is the one organization the account is for.
 *
 * ADR : github-projects-is-its-own-plugin (amendment 2026-12-08 : this file is a copy of
 *       the GitHub plugin's token handling, adapted ; a change to how GitHub tokens are
 *       checked is made to every GitHub plugin) ; one-place-to-authorize-services-token-first.
 * Spec : docs/spec/gateway-risk-model.md §7.2bis (the grant). Handbook :
 *        docs/handbook/services/github-org.md ("Token").
 *
 * Written from GitHub's documentation, read 2026-12-08 : "Permissions required for
 * fine-grained personal access tokens" (organization permissions "Secrets" and
 * "Variables" ; repository permission "Metadata"), "REST API endpoints for GitHub
 * Actions Secrets" and "… Variables" (organization endpoints), "Setting a personal
 * access token policy for your organization" (an owner approves each fine-grained token
 * by default ; until then it reads public resources only).
 *
 * Checked at paste (`verifyGithubOrgToken`) : the token is fine-grained ; `GET /user`
 * names the account and its expiration header the expiry ; `GET /orgs/{org}` names the
 * organization in GitHub's spelling ; `GET /orgs/{org}/actions/secrets` and
 * `…/variables` prove both permissions are granted and in force. GitHub gives no sign
 * that tells a token waiting for an owner's approval from one missing a permission or
 * made for another owner : a refusal there names every cause, the approval first.
 */

import {
  CredentialRefusal,
  expectCredentialKind,
  httpJson,
  isRecord,
  isUpstreamAuthError,
  isUpstreamHttpError,
  type AccountContext,
  type ApiKeyCredentialSpec,
  type CredentialCheck,
  type TokenPermission,
} from '@vaubaan/plugin-sdk';

import { GITHUB_API_BASE, HTTP_FORBIDDEN, HTTP_NOT_FOUND, githubApiHeaders } from './api.ts';
import { orgLogin } from './call.ts';
import { ORGANIZATION_FIELD, TOKEN_FIELD } from './fields.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

export { ORGANIZATION_FIELD, TOKEN_FIELD } from './fields.ts';

/** Where a person manages their fine-grained tokens at GitHub. */
export const GITHUB_TOKENS_PAGE = 'https://github.com/settings/personal-access-tokens';

/** Response header carrying a personal access token's expiry, when GitHub sends it. */
export const GITHUB_TOKEN_EXPIRATION_HEADER = 'github-authentication-token-expiration';

/** Fine-grained tokens start with `github_pat_` ; classic ones (`ghp_`) are refused. */
export const GITHUB_FINE_GRAINED_TOKEN_PATTERN = '^github_pat_[A-Za-z0-9_]{20,255}$';

/** Why a classic token (or any other kind) is refused, in one sentence. */
export const NOT_FINE_GRAINED =
  'GitHub: this is not a fine-grained personal access token (github_pat_…). A classic token reaches every organization and repository of its account; make a fine-grained one whose resource owner is the organization.';

/**
 * The permissions to tick, as GitHub's token page names them, each with the tools it
 * serves : the repository permission first, then the organization's.
 */
export const GITHUB_ORG_TOKEN_PERMISSIONS: readonly TokenPermission[] = [
  // Read on every repository (All repositories) : turns `owner/name` into the ids GitHub
  // takes for the repositories that read a secret or a variable.
  {
    name: 'Metadata',
    access: 'read',
    tools: [
      TOOL.setSecret,
      TOOL.setSecretRepositories,
      TOOL.setVariable,
      TOOL.setVariableRepositories,
    ],
  },
  {
    name: 'Secrets',
    access: 'read-write',
    tools: [
      TOOL.listSecrets,
      TOOL.listSecretRepositories,
      TOOL.setSecret,
      TOOL.setSecretRepositories,
      TOOL.deleteSecret,
    ],
  },
  {
    name: 'Variables',
    access: 'read-write',
    tools: [
      TOOL.listVariables,
      TOOL.getVariable,
      TOOL.listVariableRepositories,
      TOOL.setVariable,
      TOOL.setVariableRepositories,
      TOOL.deleteVariable,
    ],
  },
];

export const githubOrgCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'fine-grained personal access token',
  fields: [
    {
      name: TOKEN_FIELD,
      label: 'Fine-grained personal access token',
      secret: true,
      pattern: GITHUB_FINE_GRAINED_TOKEN_PATTERN,
      placeholder: 'github_pat_…',
      help: 'A classic token (ghp_…) is refused: it reaches every organization of its account.',
    },
    {
      name: ORGANIZATION_FIELD,
      label: 'Organization',
      secret: false,
      pattern: '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$',
      placeholder: 'my-organization',
      help: 'The organization whose Actions secrets and variables this account keeps, as in its address on GitHub. One account per organization.',
    },
  ],
  createUrl: GITHUB_TOKENS_PAGE,
  guide: {
    steps: [
      {
        do: 'Sign in to GitHub as the account the agents will act as: an owner of the organization, or a member whose role manages its Actions secrets and variables.',
      },
      {
        do: 'Open the page and start a new fine-grained token.',
        path: [
          'Settings',
          'Developer settings',
          'Personal access tokens',
          'Fine-grained tokens',
          'Generate new token',
        ],
        url: GITHUB_TOKENS_PAGE,
      },
      { do: 'Choose the organization.', path: ['Resource owner'] },
      {
        do: 'Choose All repositories, so a repository can be named by its name.',
        path: ['Repository access', 'All repositories'],
      },
      {
        do: 'Tick every permission below at the access shown: Metadata under repositories, Secrets and Variables under the organization.',
        path: ['Permissions'],
      },
      {
        do: 'Generate the token and copy it. If the organization asks an owner to approve tokens, the token waits until an owner approves it in the organization settings, under Personal access tokens, Pending requests.',
        path: ['Generate token'],
      },
      { do: 'Paste it here with the organization.' },
    ],
    permissions: GITHUB_ORG_TOKEN_PERMISSIONS,
    reach: {
      what: 'Resource owner and repository access',
      grant:
        'The organization, All repositories (Metadata read only), Secrets and Variables read and write',
      why: "GitHub grants an organization's Secrets and Variables for all of them at once, and a repository is named by its id. This gateway keeps every mission to the secrets and variables it holds, and to the acts it names.",
    },
    expiry: { kind: 'service-reports' },
    docsUrl:
      'https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens',
  },
  verify: verifyGithubOrgToken,
};

/** The pasted token. */
export function githubOrgTokenOf(ctx: Pick<AccountContext, 'credential'>): string {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const token = secret.fields[TOKEN_FIELD];
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error(`${SERVICE_ID}: the stored token has no '${TOKEN_FIELD}' field`);
  }
  return token;
}

/** The organization the account is for. Its field's pattern is checked at paste : a bad one is a host bug. */
export function accountOrgOf(ctx: Pick<AccountContext, 'credential'>): string {
  const secret = expectCredentialKind(SERVICE_ID, ctx.credential, 'api-key');
  const org = orgLogin(secret.fields[ORGANIZATION_FIELD]);
  if (org === null)
    throw new Error(`${SERVICE_ID}: the stored '${ORGANIZATION_FIELD}' is malformed`);
  return org;
}

/**
 * Who the token acts as and when it expires, the organization in GitHub's spelling, then
 * that the token reads its secrets and variables. A 401 on `/user` is a rejected token
 * (`UpstreamAuthError`) ; every cause this check can name is a `CredentialRefusal`.
 */
export async function verifyGithubOrgToken(ctx: AccountContext): Promise<CredentialCheck> {
  const token = githubOrgTokenOf(ctx);
  if (!new RegExp(GITHUB_FINE_GRAINED_TOKEN_PATTERN).test(token)) {
    throw new CredentialRefusal(NOT_FINE_GRAINED);
  }
  let expiration: string | null = null;
  const fetchKeepingExpiry: typeof fetch = async (input, init) => {
    const res = await ctx.fetch(input, { ...init, redirect: 'error' });
    expiration = res.headers.get(GITHUB_TOKEN_EXPIRATION_HEADER);
    return res;
  };
  const user = await httpJson(
    { fetch: fetchKeepingExpiry, ...(ctx.signal ? { signal: ctx.signal } : {}) },
    { url: `${GITHUB_API_BASE}/user`, headers: githubApiHeaders(token) },
    isRecord,
  );
  const org = await fetchOrganization(ctx);
  for (const store of ['secrets', 'variables'] as const) await proveStore(ctx, org, store);
  return {
    account: typeof user.login === 'string' ? user.login : null,
    expiresAt: expiryOf(expiration),
    // The account's top level: the one organization it is made for.
    top: { word: 'organization', name: org },
  };
}

/** `2026-12-31 00:00:00 UTC` (GitHub's format) ; anything else is "not said". */
export function expiryOf(header: string | null): string | null {
  if (!header) return null;
  const iso = header.trim().replace(' UTC', 'Z').replace(' ', 'T');
  const at = Date.parse(iso);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/** `GET /orgs/{org}` : the organization's login as GitHub spells it ; a 404 is a refusal. */
async function fetchOrganization(ctx: AccountContext): Promise<string> {
  const named = accountOrgOf(ctx);
  try {
    const org = await httpJson(
      ctx,
      {
        url: `${GITHUB_API_BASE}/orgs/${encodeURIComponent(named)}`,
        headers: githubApiHeaders(githubOrgTokenOf(ctx)),
        what: `${SERVICE_ID} GET organization`,
      },
      isRecord,
    );
    return orgLogin(org.login) ?? named;
  } catch (err) {
    if (isUpstreamHttpError(err) && err.status === HTTP_NOT_FOUND) {
      throw new CredentialRefusal(
        `GitHub: there is no organization ${named}, or this token cannot see it. Check its name as in its address on GitHub.`,
      );
    }
    throw err;
  }
}

/** The HTTP status of a typed upstream failure, or `null`. */
export function statusOf(err: unknown): number | null {
  if (isUpstreamAuthError(err)) return err.upstreamStatus;
  return isUpstreamHttpError(err) ? err.status : null;
}

/** The first line of GitHub's `message` in a failure, quoted at most 200 characters. */
export function githubSaid(err: unknown): string {
  const text = err instanceof Error ? err.message : '';
  const message = /"message"\s*:\s*"([^"]{1,200})/.exec(text)?.[1];
  return message ?? '';
}

/**
 * `GET /orgs/{org}/actions/<store>?per_page=1`. Refused (403) or not found (404) : the
 * token cannot read them, for a cause GitHub does not tell apart.
 */
async function proveStore(
  ctx: AccountContext,
  org: string,
  store: 'secrets' | 'variables',
): Promise<void> {
  try {
    await httpJson(
      ctx,
      {
        url: `${GITHUB_API_BASE}/orgs/${encodeURIComponent(org)}/actions/${store}?per_page=1`,
        headers: githubApiHeaders(githubOrgTokenOf(ctx)),
        what: `${SERVICE_ID} GET ${store}`,
      },
      isRecord,
    );
  } catch (err) {
    const status = statusOf(err);
    if (status !== HTTP_FORBIDDEN && status !== HTTP_NOT_FOUND) throw err;
    throw new CredentialRefusal(storeRefusal(org, store, githubSaid(err)));
  }
}

/** Why the token cannot read the organization's secrets or variables : every cause, the approval first. */
export function storeRefusal(org: string, store: 'secrets' | 'variables', said: string): string {
  const permission = store === 'secrets' ? 'Secrets' : 'Variables';
  return (
    `GitHub refused this token the Actions ${store} of ${org}${said ? ` (GitHub: “${said}”)` : ''}. ` +
    `If ${org} asks an owner to approve tokens, an owner approves it in the organization settings, under Personal access tokens, Pending requests; then paste it again. ` +
    `Otherwise check that its resource owner is ${org}, that ${permission} is Read and write under the organization's permissions, and that your account may manage the organization's ${store}.`
  );
}
