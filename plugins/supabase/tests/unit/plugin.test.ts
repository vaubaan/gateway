/**
 * Mandatory suite of the `supabase` plugin : the SDK kit, the credential
 * spec, `execute` and `discoverResources` against `mockFetch`. No network :
 * an unmatched request fails the test.
 */
import { describe, expect, test } from 'vitest';

import {
  discoveredList,
  type AccountContext,
  type ExecuteContext,
  type ApiKeySecret,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  mockFetch,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import {
  MAX_DISCOVERED_PROJECTS,
  SUPABASE_API_BASE,
  supabasePlugin,
  supabaseToolActions,
} from '../../src/index.ts';
import { resultJson, sentQuery } from './support.ts';

const STAGING_REF = 'tlqgxnezmthbpzhdwxgi';
const PROD_REF = 'prodxxxxxxxxxxxxxxxx';

const staging: Resource = {
  service: 'supabase',
  ref: STAGING_REF,
  displayName: 'Acme / app-staging',
};
const prod: Resource = {
  service: 'supabase',
  ref: PROD_REF,
  displayName: 'Acme / app',
};

const tokenSecret = (overrides: Partial<ApiKeySecret> = {}): ApiKeySecret => ({
  kind: 'api-key',
  fields: { access_token: 'sbp_access' },
  metadata: { account: 'acme' },
  ...overrides,
});

const connCtx = (
  fetch: typeof globalThis.fetch,
  overrides: Partial<AccountContext> = {},
): AccountContext => ({
  credential: tokenSecret(),
  fetch,
  ...overrides,
});

const execCtx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [staging],
): ExecuteContext => executeContextOf(supabasePlugin, { ...connCtx(fetch), resources });

// ─────────────────────────────────────────────────────────────────────────────
// Structural kit
// ─────────────────────────────────────────────────────────────────────────────

describe('supabase plugin — structural kit', () => {
  test('declares 50 tools, the same set its tool actions name', () => {
    const declared = supabasePlugin.tools.map((t) => t.name).sort();
    expect(declared).toHaveLength(50);
    expect(declared).toEqual(Object.keys(supabaseToolActions).sort());
  });

  // The identifier proof runs the plugin's own `examples` (`src/examples.ts`), each sample with
  // its resources.
  const SAMPLES: ToolSamples = supabasePlugin.examples;

  // What is executed is what was split (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `parts` and
  // through `execute`. The finer cases are in this plugin's identifier tests.
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(supabasePlugin, SAMPLES, {
      resources: [staging],
      context: (fetch, resources) => execCtx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(50);
    // Found by running the samples : the arguments that are a segment of a request path.
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([
      'function_slug',
      'project_ref',
      'provider_id',
      'tpa_id',
      'type',
    ]);
    // Whatever the split refused, execute sent nothing for.
    expect(report.refusedBySplit).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });

  test('project ref resolution : explicit must be a known project, never deduced', () => {
    expect(
      supabasePlugin.parts('supabase__get_project', { project_ref: PROD_REF }, [staging]),
    ).toEqual({
      declined: `'${PROD_REF}' is not a known project`,
      unknown: { type: 'project', ref: PROD_REF },
    });
    const missing = {
      declined:
        'project_ref: argument missing; name the project with project_ref, its ref or its name. supabase__list_projects lists the ones you can name.',
    };
    expect(supabasePlugin.parts('supabase__get_project', {}, [staging, prod])).toEqual(missing);
    expect(supabasePlugin.parts('supabase__get_project', {}, [prod])).toEqual(missing);
    expect(
      supabasePlugin.parts('supabase__get_project', { project_ref: 'a b' }, [staging]),
    ).toEqual({
      declined: "'a b' is not a known project",
      unknown: { type: 'project', ref: 'a b' },
    });
    expect(
      supabasePlugin.parts('supabase__get_project', { project_ref: 'a\nb' }, [staging]),
    ).toEqual({
      declined: 'project_ref: missing or malformed.',
    });
    expect(
      supabasePlugin.parts('supabase__get_project', { project_ref: [PROD_REF] }, [staging]),
    ).toEqual({
      declined: 'project_ref: missing or malformed.',
    });
    expect(supabasePlugin.parts('supabase__nope', { project_ref: STAGING_REF }, [staging])).toEqual(
      {
        declined: "unknown supabase tool 'supabase__nope'.",
      },
    );
    const ok = supabasePlugin.parts('supabase__get_project', { project_ref: PROD_REF }, [prod]);
    expect('parts' in ok && ok.parts[0]!.resource).toBe(PROD_REF);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Credential spec
// ─────────────────────────────────────────────────────────────────────────────

describe('supabase credential', () => {
  test('a personal access token of the Management API, the one way of connecting', () => {
    const c = supabasePlugin.credential;
    expect(c.kind).toBe('api-key');
    if (c.kind !== 'api-key') return;
    expect(c.fields.map((f) => f.name)).toEqual(['access_token']);
    expect(c.createUrl).toBe('https://supabase.com/dashboard/account/tokens');
    expect(c.guide?.permissions.length).toBeGreaterThan(0);
    expect('refresh' in supabasePlugin).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// execute
// ─────────────────────────────────────────────────────────────────────────────

describe('executeSupabase with mockFetch', () => {
  test('sends the access token as bearer and returns the payload as text', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${SUPABASE_API_BASE}/projects/${STAGING_REF}`, body: { name: 'app' } },
    ]);
    const result = await supabasePlugin.execute(execCtx(fetch), 'supabase__get_project', {
      project_ref: STAGING_REF,
    });
    expect(result.isError).toBeUndefined();
    expect(resultJson(result)).toEqual({ name: 'app' });
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer sbp_access');
  });

  test('execute_sql, list_tables and list_migrations use the read-only query endpoint', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${SUPABASE_API_BASE}/projects/${STAGING_REF}/database/query/read-only`,
        respond: (c) => [{ echoed: sentQuery(c) }],
      },
    ]);
    const ctx = execCtx(fetch);
    await supabasePlugin.execute(ctx, 'supabase__execute_sql', {
      project_ref: STAGING_REF,
      query: 'select 1',
    });
    await supabasePlugin.execute(ctx, 'supabase__list_tables', {
      project_ref: STAGING_REF,
      schemas: ['public', 'app_v2'],
    });
    await supabasePlugin.execute(ctx, 'supabase__list_migrations', { project_ref: STAGING_REF });
    expect(fetch.calls).toHaveLength(3);
    expect(sentQuery(fetch.calls[0]!)).toBe('select 1');
    expect(sentQuery(fetch.calls[1]!)).toContain("in ('public','app_v2')");
    expect(sentQuery(fetch.calls[2]!)).toContain('schema_migrations');

    // A schema name that is not an identifier is refused, not quoted into the SQL text.
    const quoted = await supabasePlugin.execute(ctx, 'supabase__list_tables', {
      project_ref: STAGING_REF,
      schemas: ["pub'lic"],
    });
    expect(quoted.isError).toBe(true);
    expect(fetch.calls).toHaveLength(3);
  });

  test('apply_migration posts name and query ; 204 answers become an ok payload', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${SUPABASE_API_BASE}/projects/${STAGING_REF}/database/migrations`,
        status: 204,
      },
    ]);
    const result = await supabasePlugin.execute(execCtx(fetch), 'supabase__apply_migration', {
      project_ref: STAGING_REF,
      name: 'add_index',
      query: 'create index ix on t(x);',
    });
    expect(fetch.calls[0]!.json).toEqual({ name: 'add_index', query: 'create index ix on t(x);' });
    expect(resultJson(result)).toEqual({ ok: true });
  });

  test('get_anon_key returns the project URL and the anon key only', async () => {
    const fetch = mockFetch([
      {
        url: `${SUPABASE_API_BASE}/projects/${STAGING_REF}/api-keys`,
        body: [
          { name: 'anon', api_key: 'anon.jwt' },
          { name: 'service_role', api_key: 'sr.jwt' },
        ],
      },
    ]);
    const result = await supabasePlugin.execute(execCtx(fetch), 'supabase__get_anon_key', {
      project_ref: STAGING_REF,
    });
    expect(resultJson(result)).toEqual({
      url: `https://${STAGING_REF}.supabase.co`,
      anon_key: 'anon.jwt',
    });
    expect(JSON.stringify(result)).not.toContain('sr.jwt');
  });

  test('data-plane tools fetch service_role once, then call the project host with it', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${SUPABASE_API_BASE}/projects/${STAGING_REF}/api-keys`,
        body: [{ name: 'service_role', api_key: 'sr.jwt' }],
        times: 1,
      },
      {
        method: 'POST',
        url: `https://${STAGING_REF}.supabase.co/storage/v1/object/avatars/dir/a-b.png`,
        body: { Key: 'avatars/dir/a-b.png' },
        times: 1,
      },
    ]);
    const result = await supabasePlugin.execute(execCtx(fetch), 'supabase__upload_object', {
      project_ref: STAGING_REF,
      bucket: 'avatars',
      path: 'dir/a-b.png',
      content_base64: Buffer.from('hello').toString('base64'),
      content_type: 'image/png',
      upsert: true,
    });
    expect(fetch.calls).toHaveLength(2);
    const upload = fetch.calls[1]!;
    expect(upload.headers.authorization).toBe('Bearer sr.jwt');
    expect(upload.headers.apikey).toBe('sr.jwt');
    expect(upload.headers['content-type']).toBe('image/png');
    expect(upload.headers['x-upsert']).toBe('true');
    expect(upload.body).toBe('hello');
    expect(resultJson(result)).toEqual({ Key: 'avatars/dir/a-b.png' });
    expect(fetch.pending()).toEqual([]);
  });

  test('401 from the Management API becomes UpstreamAuthError', async () => {
    const fetch = mockFetch([{ url: /\/projects\//, status: 401, body: { message: 'nope' } }]);
    await expect(
      supabasePlugin.execute(execCtx(fetch), 'supabase__list_functions', {
        project_ref: STAGING_REF,
      }),
    ).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 401 });
  });

  test('an undeclared tool is an error result, not a call', async () => {
    const fetch = mockFetch([]);
    const result = await supabasePlugin.execute(execCtx(fetch), 'supabase__not_a_tool', {
      project_ref: STAGING_REF,
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  test('forwards the abort signal to fetch', async () => {
    const controller = new AbortController();
    let seen: AbortSignal | null | undefined;
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      seen = init?.signal;
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    await supabasePlugin.execute(
      { ...execCtx(fetch), signal: controller.signal },
      'supabase__get_project',
      { project_ref: STAGING_REF },
    );
    expect(seen).toBe(controller.signal);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// discoverResources
// ─────────────────────────────────────────────────────────────────────────────

describe('discoverSupabaseResources', () => {
  test('one resource per project, named after its organization, with non-secret metadata', async () => {
    const fetch = mockFetch([
      {
        url: `${SUPABASE_API_BASE}/organizations`,
        body: [
          { id: 'org-1', slug: 'acme', name: 'Acme' },
          { id: 'org-2', slug: 'side', name: 'Side project' },
        ],
      },
      {
        url: `${SUPABASE_API_BASE}/projects`,
        body: [
          {
            id: STAGING_REF,
            name: 'app-staging',
            organization_id: 'org-1',
            region: 'eu-west-1',
            status: 'ACTIVE_HEALTHY',
          },
          { ref: PROD_REF, name: 'app', organization_slug: 'side', region: 'eu-west-1' },
          { name: 'no-ref-is-skipped' },
        ],
      },
    ]);
    const { resources } = discoveredList(await supabasePlugin.discoverResources(connCtx(fetch)));
    expect(resources).toEqual([
      { service: 'supabase', ref: 'account', type: 'account', displayName: 'Supabase account' },
      {
        service: 'supabase',
        ref: STAGING_REF,
        type: 'project',
        parent: 'account',
        fields: { type: 'main' },
        displayName: 'Acme / app-staging',
        metadata: {
          organization: 'org-1',
          organization_name: 'Acme',
          region: 'eu-west-1',
          status: 'ACTIVE_HEALTHY',
        },
      },
      {
        service: 'supabase',
        ref: PROD_REF,
        type: 'project',
        parent: 'account',
        fields: { type: 'main' },
        displayName: 'Side project / app',
        metadata: { organization: 'side', organization_name: 'Side project', region: 'eu-west-1' },
      },
    ]);
    for (const call of fetch.calls) expect(call.headers.authorization).toBe('Bearer sbp_access');
  });

  test("each project's preview branches are resources of their own, of type preview (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths)", async () => {
    const BRANCH_REF = 'hrrzrckpczvaugzjrlie';
    const STAGING_BRANCH_REF = 'stagingbranchrefxxxx';
    const fetch = mockFetch([
      { url: `${SUPABASE_API_BASE}/organizations`, body: [{ id: 'org-1', name: 'Acme' }] },
      {
        url: `${SUPABASE_API_BASE}/projects`,
        body: [
          {
            ref: STAGING_REF,
            name: 'app',
            organization_id: 'org-1',
            region: 'eu-west-1',
            status: 'ACTIVE_HEALTHY',
          },
          { ref: PROD_REF, name: 'other', organization_id: 'org-1' },
        ],
      },
      {
        url: `${SUPABASE_API_BASE}/projects/${STAGING_REF}/branches`,
        body: [
          // The default branch is the project itself: never a second resource.
          { project_ref: STAGING_REF, name: 'main', is_default: true },
          {
            project_ref: BRANCH_REF,
            name: 'feature/login',
            git_branch: 'feature/login',
            pr_number: 89,
            is_default: false,
            persistent: false,
            status: 'MIGRATIONS_PASSED',
          },
          // A persistent branch is the owner's to label.
          {
            project_ref: STAGING_BRANCH_REF,
            name: 'develop',
            git_branch: 'develop',
            persistent: true,
          },
          // A ref outside the grammar names nothing a call could reach.
          { project_ref: 'Not A Ref', name: 'odd' },
        ],
      },
      // Branching off on this project: its branches are not listed, the project still is.
      { url: `${SUPABASE_API_BASE}/projects/${PROD_REF}/branches`, status: 400, body: {} },
    ]);
    const { resources } = discoveredList(await supabasePlugin.discoverResources(connCtx(fetch)));
    expect(resources.map((r) => r.ref)).toEqual([
      'account',
      STAGING_REF,
      PROD_REF,
      BRANCH_REF,
      STAGING_BRANCH_REF,
    ]);
    expect(resources[3]).toEqual({
      service: 'supabase',
      ref: BRANCH_REF,
      type: 'project',
      parent: 'account',
      fields: { type: 'preview' },
      displayName: 'Acme / app / feature/login',
      metadata: {
        organization: 'org-1',
        organization_name: 'Acme',
        region: 'eu-west-1',
        parent_project_ref: STAGING_REF,
        git_branch: 'feature/login',
        pr_number: 89,
        persistent: false,
        status: 'MIGRATIONS_PASSED',
      },
    });
    expect(resources[4]!.fields).toEqual({ type: 'main' });
    expect(resources[4]!.metadata).toMatchObject({
      parent_project_ref: STAGING_REF,
      persistent: true,
    }); // The default branch is no resource, and no resource carries whether a branch is the default.
    expect(resources.some((r) => r.metadata !== undefined && 'is_default' in r.metadata)).toBe(
      false,
    );
  });

  test('caps the list, flags it truncated and warns through the logger', async () => {
    const many = Array.from({ length: MAX_DISCOVERED_PROJECTS + 5 }, (_, k) => ({
      ref: `p${String(k).padStart(19, '0')}`,
      name: `p${k}`,
    }));
    const fetch = mockFetch([
      { url: `${SUPABASE_API_BASE}/organizations`, body: [] },
      { url: `${SUPABASE_API_BASE}/projects`, body: many },
    ]);
    const warnings: string[] = [];
    const logger = {
      debug: () => {},
      info: () => {},
      warn: (m: string) => warnings.push(m),
      error: () => {},
    };
    const outcome = await supabasePlugin.discoverResources(connCtx(fetch, { logger }));
    expect(outcome).toMatchObject({ truncated: true });
    const { resources } = discoveredList(outcome);
    // The cap counts projects; the account's root comes on top.
    expect(resources).toHaveLength(MAX_DISCOVERED_PROJECTS + 1);
    expect(resources[1]!.displayName).toBe('p0');
    expect(warnings).toHaveLength(1);
  });

  test('projects up to the cap and their preview branches past it: flagged truncated, the projects kept', async () => {
    const atCap = Array.from({ length: MAX_DISCOVERED_PROJECTS }, (_, k) => ({
      ref: `p${String(k).padStart(19, '0')}`,
      name: `p${k}`,
    }));
    const branchesOf = (url: string) => [
      { project_ref: `b${url.split('/').at(-2)!.slice(1)}`, name: 'pr', persistent: false },
    ];
    const fetch = mockFetch([
      { url: `${SUPABASE_API_BASE}/organizations`, body: [] },
      { url: `${SUPABASE_API_BASE}/projects`, body: atCap },
      { url: /\/branches$/, respond: (call) => branchesOf(String(call.url)) },
    ]);
    const outcome = await supabasePlugin.discoverResources(connCtx(fetch));
    expect(outcome).toMatchObject({ truncated: true });
    expect(discoveredList(outcome).resources).toHaveLength(MAX_DISCOVERED_PROJECTS + 1);
  });

  test('a list within the cap is a plain list, never flagged', async () => {
    const fetch = mockFetch([
      { url: `${SUPABASE_API_BASE}/organizations`, body: [] },
      { url: `${SUPABASE_API_BASE}/projects`, body: [{ ref: STAGING_REF, name: 'app' }] },
      { url: /\/branches$/, body: [] },
    ]);
    const outcome = await supabasePlugin.discoverResources(connCtx(fetch));
    expect(Array.isArray(outcome)).toBe(true);
  });

  test('403 on discovery becomes UpstreamAuthError', async () => {
    const fetch = mockFetch([{ url: /api\.supabase\.com/, status: 403, body: {} }]);
    await expect(supabasePlugin.discoverResources(connCtx(fetch))).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 403,
    });
  });
});
