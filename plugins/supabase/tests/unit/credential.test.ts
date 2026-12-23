/**
 * The personal access token of Supabase (`credential.ts`) against
 * `mockFetch` : the check at paste, discovery and a tool call with the pasted
 * token as bearer. No network.
 */
import { describe, expect, test } from 'vitest';

import {
  discoveredList,
  UpstreamAuthError,
  type AccountContext,
  type ExecuteContext,
} from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch, executeContextOf } from '@vaubaan/plugin-sdk/testing';

import supabasePlugin, {
  SUPABASE_API_BASE,
  supabaseCredential,
  verifySupabaseToken,
} from '../../src/index.ts';
import underTest from '../../src/index.ts';

const PAT = 'sbp_fc0123456789abcdef0123456789abcdef0123';
const REF = 'tlqgxnezmthbpzhdwxgi';

function ctx(fetch: MockFetch): AccountContext {
  return {
    credential: { kind: 'api-key', fields: { access_token: PAT }, metadata: {} },
    fetch,
  };
}

describe('supabase token — the declaration', () => {
  test('a personal access token is the one way of connecting', () => {
    expect(supabasePlugin.credential).toBe(supabaseCredential);
    expect(supabaseCredential.kind).toBe('api-key');
  });

  test('the field takes a personal access token and nothing else', () => {
    const pattern = new RegExp(supabaseCredential.fields[0]!.pattern!);
    expect(pattern.test(PAT)).toBe(true);
    expect(pattern.test('eyJhbGciOiJIUzI1NiJ9.service_role')).toBe(false);
  });
});

describe('supabase token — the guide follows the Generate token screen', () => {
  const guide = supabaseCredential.kind === 'api-key' ? supabaseCredential.guide : undefined;
  const steps = guide?.steps.map((step) => step.do).join(' ') ?? '';

  test('the guide chooses the Full access preset and asks to check no permission one by one', () => {
    expect(guide?.preset).toBe('Full access');
    expect(guide?.steps.some((step) => step.path?.includes('Full access'))).toBe(true);
    expect(steps).not.toMatch(/check that every permission/i);
    expect(steps).not.toMatch(/\btick\b/i);
  });

  test("the permissions sit under Supabase's categories, in its order, with its access words", () => {
    const categories = [...new Set(guide?.permissions.map((p) => p.category))];
    expect(categories).toEqual([
      'Project',
      'Database',
      'Application services',
      'Infrastructure and delivery',
      'Account and organization',
    ]);
    expect(guide?.accessWords).toEqual({ read: 'Read only', readWrite: 'Read and write' });
  });

  test('the steps follow the screen: Expires in, Resource access, the preset, then Review access', () => {
    const at = (label: string): number =>
      guide?.steps.findIndex((step) => step.path?.includes(label)) ?? -1;
    expect(at('Expires in')).toBeGreaterThan(-1);
    expect(at('Expires in')).toBeLessThan(at('Resource access'));
    expect(at('Resource access')).toBeLessThan(at('Full access'));
    expect(at('Full access')).toBeLessThan(at('Review access'));
  });

  test('the expiry step says why about 90 days rather than the 7 Supabase recommends', () => {
    expect(guide?.expiry).toEqual({ kind: 'person-types', recommendedDays: 90 });
    const expiresIn = guide?.steps.find((step) => step.path?.includes('Expires in'));
    expect(expiresIn?.do).toMatch(/about 90 days rather than the 7 Supabase recommends: .+/);
  });
});

describe('supabase token — verify at paste', () => {
  const projects = (body: unknown, status = 200) => ({
    method: 'GET',
    url: `${SUPABASE_API_BASE}/projects`,
    status,
    body,
  });
  const organizations = (body: unknown, status = 200) => ({
    method: 'GET',
    url: `${SUPABASE_API_BASE}/organizations`,
    status,
    body,
  });

  test('the organisations it reaches name the account; no expiry is exposed', async () => {
    const fetch = mockFetch([
      projects([{ ref: REF, name: 'app' }]),
      organizations([{ name: 'Acme' }, { name: 'Side' }, { name: 'Third' }, { name: 'Fourth' }]),
    ]);
    expect(await verifySupabaseToken(ctx(fetch))).toEqual({
      account: 'Acme, Side, Third and 1 more',
      expiresAt: null,
    });
    expect(fetch.calls.map((c) => c.headers.authorization)).toEqual([
      `Bearer ${PAT}`,
      `Bearer ${PAT}`,
    ]);
  });

  test('a token of one organisation names it as the account top level', async () => {
    const fetch = mockFetch([
      projects([{ ref: REF, name: 'app' }]),
      organizations([{ name: 'acme' }]),
    ]);
    expect(await verifySupabaseToken(ctx(fetch))).toEqual({
      account: 'acme',
      expiresAt: null,
      top: { word: 'organization', name: 'acme' },
    });
  });

  test('a token limited to chosen projects, refused the organisations, is named after its projects', async () => {
    const fetch = mockFetch([
      projects([
        { ref: REF, name: 'app' },
        { ref: 'abcdefghijklmnopqrst', name: 'app-staging' },
      ]),
      organizations({ message: 'forbidden' }, 403),
    ]);
    expect(await verifySupabaseToken(ctx(fetch))).toEqual({
      account: 'app, app-staging',
      expiresAt: null,
    });
  });

  test('a project without a name is named by its ref', async () => {
    const fetch = mockFetch([projects([{ ref: REF }]), organizations({}, 403)]);
    expect(await verifySupabaseToken(ctx(fetch))).toEqual({ account: REF, expiresAt: null });
  });

  test.each<[string, unknown, number]>([
    ['lists no project', [], 200],
    ['lists only projects without a ref', [{ name: 'app' }], 200],
    ['may not list projects', { message: 'forbidden' }, 403],
  ])('a token that %s is refused, saying what to choose at Supabase', async (_l, body, status) => {
    const fetch = mockFetch([projects(body, status), organizations([{ name: 'Acme' }])]);
    const refusal = verifySupabaseToken(ctx(fetch));
    await expect(refusal).rejects.toMatchObject({ name: 'CredentialRefusal' });
    await expect(refusal).rejects.toThrow(
      /reaches no project.*Resource access.*Projects \(account-wide\) at Read only/,
    );
    // The plugin's own sentence: the host writes "Supabase:" before it, once.
    await expect(refusal).rejects.not.toThrow(/^Supabase/);
  });

  test('a rejected token is an UpstreamAuthError, not a refusal of the plugin', async () => {
    const fetch = mockFetch([projects({}, 401), organizations({}, 401)]);
    const failure = verifySupabaseToken(ctx(fetch));
    await expect(failure).rejects.toBeInstanceOf(UpstreamAuthError);
    await expect(failure).rejects.not.toMatchObject({ name: 'CredentialRefusal' });
  });

  test('a 401 on the organisations is a rejected token too', async () => {
    const fetch = mockFetch([projects([{ ref: REF, name: 'app' }]), organizations({}, 401)]);
    await expect(verifySupabaseToken(ctx(fetch))).rejects.toBeInstanceOf(UpstreamAuthError);
  });
});

describe('supabase token — discovery and execution', () => {
  test('discovery and a Management API call carry the pasted token', async () => {
    const fetch = mockFetch([
      {
        url: `${SUPABASE_API_BASE}/organizations`,
        body: [{ id: 'o', slug: 'acme', name: 'Acme' }],
      },
      {
        url: `${SUPABASE_API_BASE}/projects`,
        body: [{ id: REF, ref: REF, name: 'app', organization_slug: 'acme' }],
      },
      { method: 'GET', url: `${SUPABASE_API_BASE}/projects/${REF}`, body: { ref: REF } },
    ]);
    const { resources } = discoveredList(await supabasePlugin.discoverResources(ctx(fetch)));
    expect(resources.map((r) => r.ref)).toEqual(['account', REF]);
    const exec: ExecuteContext = executeContextOf(underTest, {
      ...ctx(fetch),
      resources,
    });
    const result = await supabasePlugin.execute(exec, 'supabase__get_project', {
      project_ref: REF,
    });
    expect(result.isError).toBeFalsy();
    for (const call of fetch.calls) expect(call.headers.authorization).toBe(`Bearer ${PAT}`);
  });
});
