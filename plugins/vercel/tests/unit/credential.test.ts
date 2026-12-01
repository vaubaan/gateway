/**
 * The Vercel access token (`credential.ts`) against `mockFetch` : the guide
 * the connect page shows and the check at paste.
 */
import { describe, expect, test } from 'vitest';

import {
  CredentialRefusal,
  UpstreamAuthError,
  UpstreamProtocolError,
  type AccountContext,
} from '@vaubaan/plugin-sdk';
import { guideText, mockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import {
  VERCEL_API_BASE,
  VERCEL_TOKENS_URL,
  vercelCredential,
  vercelPlugin,
  verifyVercelToken,
} from '../../src/index.ts';

const CURRENT = `${VERCEL_API_BASE}/v5/user/tokens/current`;
const TEAM = `${VERCEL_API_BASE}/v2/teams/team_abc`;

const PROJECT = `${VERCEL_API_BASE}/v9/projects/prj_app`;

const ctx = (
  fetch: typeof globalThis.fetch,
  fields: Record<string, string> = { token: 'vcp_secret', team_id: 'team_abc' },
): AccountContext => ({
  credential: { kind: 'api-key', fields, metadata: {} },
  fetch,
});

const projectCtx = (fetch: typeof globalThis.fetch): AccountContext =>
  ctx(fetch, { token: 'vcp_secret', project_id: 'prj_app' });

const current = (token: Record<string, unknown>): MockRoute => ({
  method: 'GET',
  url: CURRENT,
  body: { token: { id: 'tk_1', name: 'gateway', ...token } },
});

describe('vercel token — the guide', () => {
  const [project, team] = vercelCredential.alternatives!;

  test('two alternatives, the narrowest first: one project, or the team (all or chosen projects)', () => {
    expect(vercelCredential.createUrl).toBe(VERCEL_TOKENS_URL);
    expect(vercelCredential.alternatives!.map((a) => [a.id, a.label, a.fields])).toEqual([
      ['project', 'One project', ['project_id']],
      ['team', 'Team', ['team_id']],
    ]);
    expect(vercelCredential.guide.reach.grant).toBe(
      'One project, or the team (all of its projects or the ones chosen), with Full access',
    );
    expect(vercelCredential.guide.reach.why).toMatch(
      /^A key per project keeps a leak or a mistake inside that project/,
    );
    expect(vercelCredential.guide.expiry).toEqual({ kind: 'service-reports' });
  });

  test('each alternative reads its ID first, then scopes the token', () => {
    const tokensStep = ['Account Settings', 'Tokens'];
    const teamPaths = team!.steps.map((step) => step.path);
    expect(teamPaths.findIndex((path) => path?.includes('Team ID'))).toBeGreaterThan(-1);
    expect(teamPaths.findIndex((path) => path?.includes('Team ID'))).toBeLessThan(
      teamPaths.findIndex((path) => path?.join() === tokensStep.join()),
    );
    expect(guideText({ ...vercelCredential.guide, steps: [] }, [team!])).toMatch(
      /Choose the team as the token's scope, then All Projects or the projects the agents will use/,
    );
    const projectPaths = project!.steps.map((step) => step.path);
    expect(projectPaths.findIndex((path) => path?.includes('Project ID'))).toBeGreaterThan(-1);
    expect(projectPaths.findIndex((path) => path?.includes('Project ID'))).toBeLessThan(
      projectPaths.findIndex((path) => path?.join() === tokensStep.join()),
    );
    expect(guideText({ ...vercelCredential.guide, steps: [] }, [project!])).toMatch(
      /scope, then that project/,
    );
  });

  test('Full access, every tool, and why: the mission narrows', () => {
    const [full, ...others] = vercelCredential.guide.permissions;
    expect(others).toEqual([]);
    expect([full!.name, full!.access]).toEqual(['Full access', 'read-write']);
    expect([...full!.tools].sort()).toEqual(vercelPlugin.tools.map((t) => t.name).sort());
    expect(guideText(vercelCredential.guide, [])).toMatch(
      /Choose the Full access permissions: each mission narrows what the account may do/,
    );
  });
});

describe('vercel token — verify at paste', () => {
  test('names the team the token opens and reads the expiry', async () => {
    const fetch = mockFetch([
      current({ expiresAt: Date.UTC(2027, 0, 31) }),
      { method: 'GET', url: TEAM, body: { id: 'team_abc', name: 'Acme', slug: 'acme' } },
    ]);
    expect(await verifyVercelToken(ctx(fetch))).toEqual({
      account: 'the Acme team',
      expiresAt: '2027-01-31T00:00:00.000Z',
    });
    expect(fetch.calls.every((c) => c.headers.authorization === 'Bearer vcp_secret')).toBe(true);
  });

  test('a token without expiration has none', async () => {
    const fetch = mockFetch([current({}), { method: 'GET', url: TEAM, body: { slug: 'acme' } }]);
    expect(await verifyVercelToken(ctx(fetch))).toEqual({
      account: 'the acme team',
      expiresAt: null,
    });
  });

  const LISTING = `${VERCEL_API_BASE}/v10/projects?teamId=team_abc&limit=100`;
  const tokenNotFound: MockRoute = {
    method: 'GET',
    url: CURRENT,
    status: 404,
    body: { error: { code: 'not_found', message: 'Token not found.' } },
  };
  const teamRefused: MockRoute = { method: 'GET', url: TEAM, status: 403, body: {} };
  const listing = (names: readonly string[]): MockRoute => ({
    method: 'GET',
    url: LISTING,
    body: { projects: names.map((name, i) => ({ id: `prj_${i}`, name })), pagination: {} },
  });

  test('a token limited to chosen projects of the team: names the projects it reaches, expiry unknown', async () => {
    const fetch = mockFetch([tokenNotFound, teamRefused, listing(['site', 'api'])]);
    expect(await verifyVercelToken(ctx(fetch))).toEqual({
      account: 'the site and api projects',
      expiresAt: null,
    });
    expect(fetch.calls.map((c) => c.url)).toEqual([CURRENT, TEAM, LISTING]);
  });

  test('a token limited to one project of the team, under Team, names that project', async () => {
    const fetch = mockFetch([current({}), teamRefused, listing(['site'])]);
    expect((await verifyVercelToken(ctx(fetch))).account).toBe('the site project');
  });

  test('beyond three projects, the account names three and counts the rest', async () => {
    const fetch = mockFetch([tokenNotFound, teamRefused, listing(['a', 'b', 'c', 'd', 'e'])]);
    expect((await verifyVercelToken(ctx(fetch))).account).toBe('the a, b, c and 2 more projects');
  });

  test.each([
    ['an empty listing', { method: 'GET', url: LISTING, body: { projects: [] } }],
    ['a refused listing (403)', { method: 'GET', url: LISTING, status: 403, body: {} }],
    [
      'a listing Vercel does not find (404)',
      { method: 'GET', url: LISTING, status: 404, body: {} },
    ],
  ])(
    'a token that reaches no project of the team is refused with the scope to choose: %s',
    async (_, route) => {
      const fetch = mockFetch([tokenNotFound, teamRefused, route]);
      const check = verifyVercelToken(ctx(fetch));
      await expect(check).rejects.toBeInstanceOf(CredentialRefusal);
      await expect(check).rejects.toThrow(
        'this token opens no project of the team team_abc. Check the Team ID, and limit the token to that team, then to All Projects or to the projects the agents will use.',
      );
    },
  );

  test('a refusal does not name Vercel: the host writes the service in front', async () => {
    const fetch = mockFetch([current({}), { method: 'GET', url: TEAM, status: 404, body: {} }]);
    await expect(verifyVercelToken(ctx(fetch))).rejects.toThrow(/^no team with the ID/);
  });

  test('a Team ID Vercel does not know (404) is refused as such', async () => {
    const fetch = mockFetch([current({}), { method: 'GET', url: TEAM, status: 404, body: {} }]);
    const check = verifyVercelToken(ctx(fetch));
    await expect(check).rejects.toBeInstanceOf(CredentialRefusal);
    await expect(check).rejects.toThrow(/no team with the ID team_abc/);
  });

  const projectRoute: MockRoute = {
    method: 'GET',
    url: PROJECT,
    body: { id: 'prj_app', name: 'site', accountId: 'team_abc' },
  };

  test('a project token: names the project, read without teamId, then reads the expiry', async () => {
    const fetch = mockFetch([projectRoute, current({ expiresAt: Date.UTC(2027, 0, 31) })]);
    expect(await verifyVercelToken(projectCtx(fetch))).toEqual({
      account: 'the site project',
      expiresAt: '2027-01-31T00:00:00.000Z',
    });
    expect(fetch.calls.map((c) => c.url)).toEqual([PROJECT, CURRENT]);
  });

  test('a project token Vercel denies its own description (404 Token not found): accepted, expiry unknown', async () => {
    const fetch = mockFetch([
      projectRoute,
      {
        method: 'GET',
        url: CURRENT,
        status: 404,
        body: { error: { code: 'not_found', message: 'Token not found.' } },
      },
    ]);
    expect(await verifyVercelToken(projectCtx(fetch))).toEqual({
      account: 'the site project',
      expiresAt: null,
    });
  });

  test.each([403, 404])(
    'a project the token does not open (HTTP %i) is refused with the scope to choose',
    async (status) => {
      const fetch = mockFetch([{ method: 'GET', url: PROJECT, status, body: {} }]);
      const check = verifyVercelToken(projectCtx(fetch));
      await expect(check).rejects.toBeInstanceOf(CredentialRefusal);
      await expect(check).rejects.toThrow(
        /does not open the project prj_app.*the team that owns it, then that project/,
      );
    },
  );

  test('a rejected token is an UpstreamAuthError', async () => {
    const fetch = mockFetch([{ method: 'GET', url: CURRENT, status: 401, body: {} }]);
    const check = verifyVercelToken(ctx(fetch));
    await expect(check).rejects.toBeInstanceOf(UpstreamAuthError);
    await expect(check).rejects.not.toBeInstanceOf(CredentialRefusal);
  });

  test('an answer that is not JSON is an UpstreamProtocolError', async () => {
    const fetch = mockFetch([{ method: 'GET', url: CURRENT, body: '<html>' }]);
    await expect(verifyVercelToken(ctx(fetch))).rejects.toBeInstanceOf(UpstreamProtocolError);
  });
});
