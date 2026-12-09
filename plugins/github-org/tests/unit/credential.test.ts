/**
 * The credential (`credential.ts`) : the guide the connect page shows, and the check at
 * paste against `mockFetch`.
 */
import { describe, expect, test } from 'vitest';

import { CredentialRefusal, UpstreamAuthError, type AccountContext } from '@vaubaan/plugin-sdk';
import { guideText, mockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import {
  GITHUB_API_BASE,
  GITHUB_TOKENS_PAGE,
  NOT_FINE_GRAINED,
  ORGANIZATION_FIELD,
  TOKEN_FIELD,
  expiryOf,
  githubOrgCredential,
  verifyGithubOrgToken,
} from '../../src/index.ts';

const TOKEN = `github_pat_${'a'.repeat(40)}`;
const API = `${GITHUB_API_BASE}/orgs/acme`;

const ctx = (fetch: typeof globalThis.fetch, token = TOKEN): AccountContext => ({
  credential: {
    kind: 'api-key',
    fields: { [TOKEN_FIELD]: token, [ORGANIZATION_FIELD]: 'ACME' },
    metadata: {},
  },
  fetch,
});

const user: MockRoute = {
  method: 'GET',
  url: `${GITHUB_API_BASE}/user`,
  body: { login: 'acme-bot' },
  headers: { 'github-authentication-token-expiration': '2026-12-31 00:00:00 UTC' },
};
/** Named `ACME` on the form, `acme` at GitHub : its spelling is GitHub's from there on. */
const org: MockRoute = {
  method: 'GET',
  url: `${GITHUB_API_BASE}/orgs/ACME`,
  body: { login: 'acme' },
};
const store = (name: string, status = 200): MockRoute => ({
  method: 'GET',
  url: `${API}/actions/${name}?per_page=1`,
  status,
  body:
    status === 200
      ? { total_count: 0, [name]: [] }
      : { message: 'Resource not accessible by personal access token' },
});

describe('the github-org token — the guide', () => {
  test('links the token page, asks the organization, Metadata read, Secrets and Variables read and write', () => {
    expect(githubOrgCredential.createUrl).toBe(GITHUB_TOKENS_PAGE);
    expect(githubOrgCredential.guide.permissions.map((p) => `${p.name}:${p.access}`)).toEqual([
      'Metadata:read',
      'Secrets:read-write',
      'Variables:read-write',
    ]);
    expect(githubOrgCredential.guide.reach.grant).toMatch(
      /All repositories \(Metadata read only\)/,
    );
    // The owner's approval is an operator step, said in the guide.
    expect(guideText(githubOrgCredential.guide)).toMatch(
      /an owner approves it in the organization settings, under Personal access tokens, Pending requests/,
    );
    expect(guideText(githubOrgCredential.guide)).not.toMatch(/Administration/);
  });
});

describe('A key not yet approved by an owner of the organization is refused at paste with a sentence saying where the owner approves it; a classic token is refused', () => {
  test('a classic token is refused by the field pattern, and by the check, with a sentence', async () => {
    const field = githubOrgCredential.fields.find((f) => f.name === TOKEN_FIELD)!;
    const pattern = new RegExp(field.pattern!);
    expect(pattern.test(TOKEN)).toBe(true);
    const classic = `ghp_${'a'.repeat(36)}`;
    expect(pattern.test(classic)).toBe(false);
    expect(field.help).toMatch(/classic token .* is refused/);
    const fetch = mockFetch([]);
    await expect(verifyGithubOrgToken(ctx(fetch, classic))).rejects.toThrow(NOT_FINE_GRAINED);
    expect(fetch.calls).toHaveLength(0);
  });

  test('a token GitHub refuses the secrets of the organization : the refusal says where an owner approves it, then the other causes', async () => {
    const fetch = mockFetch([user, org, store('secrets', 403)]);
    const error = await verifyGithubOrgToken(ctx(fetch)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CredentialRefusal);
    const message = (error as Error).message;
    expect(message).toMatch(
      /an owner approves it in the organization settings, under Personal access tokens, Pending requests/,
    );
    expect(message).toMatch(/resource owner is acme, that Secrets is Read and write/);
    expect(message).toMatch(/GitHub: “Resource not accessible by personal access token”/);
  });

  test('the same for the variables', async () => {
    const fetch = mockFetch([user, org, store('secrets'), store('variables', 404)]);
    await expect(verifyGithubOrgToken(ctx(fetch))).rejects.toThrow(/Variables is Read and write/);
  });
});

describe('Connecting a github-org account names the organization', () => {
  test("the account, its expiry, and the organization in GitHub's spelling as its top level", async () => {
    const fetch = mockFetch([user, org, store('secrets'), store('variables')]);
    expect(await verifyGithubOrgToken(ctx(fetch))).toEqual({
      account: 'acme-bot',
      expiresAt: '2026-12-31T00:00:00.000Z',
      top: { word: 'organization', name: 'acme' },
    });
    expect(fetch.calls[1]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test('an organization GitHub does not show is a refusal ; a rejected token an UpstreamAuthError', async () => {
    const missing = mockFetch([
      user,
      { method: 'GET', url: `${GITHUB_API_BASE}/orgs/ACME`, status: 404, body: {} },
    ]);
    await expect(verifyGithubOrgToken(ctx(missing))).rejects.toThrow(/no organization ACME/);
    const rejected = mockFetch([{ method: 'GET', url: `${GITHUB_API_BASE}/user`, status: 401 }]);
    await expect(verifyGithubOrgToken(ctx(rejected))).rejects.toBeInstanceOf(UpstreamAuthError);
  });

  test('an expiry GitHub does not write as expected is not guessed', () => {
    expect(expiryOf(null)).toBeNull();
    expect(expiryOf('soon')).toBeNull();
  });
});
