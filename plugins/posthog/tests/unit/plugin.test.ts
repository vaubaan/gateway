/**
 * The PostHog plugin : the SDK kit, the split and `execute` against
 * `mockFetch`. No test calls PostHog.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { discoveredList, type ExecuteContext, type Resource } from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  assertPluginWellFormed,
  mockFetch,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import { API_KEY_FIELD, REGION_FIELD, REGION_HOSTS, SERVICE_ID, TOOL } from '../../src/identity.ts';
import defaultExport, {
  ACTION,
  EXAMPLE_PROD,
  EXAMPLE_STAGING,
  posthogPlugin as definedPlugin,
} from '../../src/index.ts';
import { MAX_ORGANIZATIONS, MAX_PROJECTS_PER_ORGANIZATION } from '../../src/execute.ts';
import { namingProject, posthogPlugin } from './naming-project.ts';
import underTest from '../../src/index.ts';

const prod = EXAMPLE_PROD;
const staging = EXAMPLE_STAGING;
const US = REGION_HOSTS.us;
const ISSUE = '01890f5e-7b3a-4c2d-9e1f-0a1b2c3d4e5f';

const ctx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [prod],
  region = 'us',
): ExecuteContext =>
  executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: { [API_KEY_FIELD]: 'phx_test', [REGION_FIELD]: region },
      metadata: {},
    },
    fetch,
    resources,
  });

/** The plugin's split, as the host calls it, on a call that names its case's project. */
const partsOf = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [prod],
) => {
  return definedPlugin.parts(tool, namingProject(args, resources), resources);
};

/** The actions of a call's parts, sorted; it throws on a refusal. */
const actions = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [prod],
): string[] => {
  const out = partsOf(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => p.action).sort();
};

/** The project each part of a call is on; it throws on a refusal. */
const projects = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [prod],
): string[] => {
  const out = partsOf(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => `${p.type}:${p.resource}`);
};

describe('posthog plugin — structural kit', () => {
  test('well-formed', () => {
    assertPluginWellFormed(posthogPlugin);
  });

  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(posthogPlugin, posthogPlugin.examples, {
      resources: [prod],
      context: (fetch, resources) => ctx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(posthogPlugin.tools.length);
  });

  test('the tools carry the names of PostHog’s MCP tools, prefixed, once', () => {
    expect(posthogPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(TOOL.dashboardGet).toBe('posthog__dashboard-get');
    expect(TOOL.executeSql).toBe('posthog__execute-sql');
  });

  test('the plugin is the default export, and its version is the package version', () => {
    expect(defaultExport).toBe(definedPlugin);
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({ version: posthogPlugin.version });
  });
});

describe('partsOfPosthog', () => {
  test('a read is read-analytics only, on the project', () => {
    expect(projects(TOOL.dashboardGet, { id: 7 })).toEqual(['project:12345']);
    for (const [tool, args] of [
      [TOOL.dashboardGet, { id: 7 }],
      [TOOL.dashboardsGetAll, {}],
      [TOOL.insightQuery, { id: 42 }],
      [TOOL.featureFlagGetAll, {}],
      [TOOL.experimentGet, { id: 5 }],
      [TOOL.annotationsList, {}],
      [TOOL.errorIssue, { issueId: ISSUE }],
    ] as const) {
      expect(actions(tool, args), tool).toEqual([ACTION.readAnalytics]);
    }
  });

  test('execute-sql is read-events, never read-analytics', () => {
    expect(projects(TOOL.executeSql, { query: 'select 1' })).toEqual(['project:12345']);
    expect(actions(TOOL.executeSql, { query: 'select 1' })).toEqual([ACTION.readEvents]);
  });

  test('saving an insight, a dashboard or an annotation is analysis-write', () => {
    const date = '2026-12-01T09:00:00Z';
    expect(actions(TOOL.insightCreate, { name: 'n', query: { kind: 'x' } })).toEqual([
      ACTION.analysisWrite,
    ]);
    expect(actions(TOOL.dashboardCreate, { name: 'n' })).toEqual([ACTION.analysisWrite]);
    expect(actions(TOOL.annotationCreate, { content: 'c', date_marker: date })).toEqual([
      ACTION.analysisWrite,
    ]);
  });

  test('an annotation is never asked on the organization : scope is not an argument', () => {
    const out = partsOf(
      TOOL.annotationCreate,
      { content: 'c', date_marker: '2026-12-01T09:00:00Z', scope: 'organization' },
      [prod],
    );
    expect('declined' in out && out.declined).toMatch(/scope/);
  });

  test('a flag change is flag-write ; a deletion flag-write and flag-delete', () => {
    for (const [tool, args] of [
      [TOOL.createFeatureFlag, { key: 'k' }],
      [TOOL.updateFeatureFlag, { id: 3, active: true }],
      [TOOL.featureFlagEnable, { id: 3 }],
      [TOOL.featureFlagDisable, { id: 3 }],
    ] as const) {
      expect(actions(tool, args), tool).toEqual([ACTION.flagWrite]);
    }
    expect(actions(TOOL.deleteFeatureFlag, { id: 3 })).toEqual([
      ACTION.flagDelete,
      ACTION.flagWrite,
    ]);
  });

  test('the project : always named, never deduced ; never one outside the mission', () => {
    expect(projects(TOOL.dashboardsGetAll, { project: '67890' }, [prod, staging])).toEqual([
      'project:67890',
    ]);
    expect(projects(TOOL.dashboardsGetAll, { project: 67890 }, [prod, staging])).toEqual([
      'project:67890',
    ]);
    const unknown = "'67890' is not a known project";
    expect(partsOf(TOOL.dashboardsGetAll, { project: '67890' }, [prod])).toMatchObject({
      declined: unknown,
    });
    const foreign: Resource = { service: 'other', ref: '67890', displayName: 'x' };
    expect(partsOf(TOOL.dashboardsGetAll, { project: '67890' }, [prod, foreign])).toMatchObject({
      declined: unknown,
    });
  });

  test('an identifier outside its grammar is refused, never escaped', () => {
    for (const hostile of ['..', '%2e%2e', '../', 'a/b', '%2f', '7/../8', '07', '-1', 1.5, '']) {
      expect(partsOf(TOOL.dashboardGet, { id: hostile }, [prod])).toEqual({
        declined: 'id: expected a numeric PostHog id',
      });
      expect(partsOf(TOOL.dashboardsGetAll, { project: hostile }, [prod])).toEqual({
        declined: 'project: expected the numeric id of a PostHog project',
      });
    }
    expect(partsOf(TOOL.errorIssue, { issueId: '../x' }, [prod])).toEqual({
      declined: 'issueId: expected the UUID of an error issue',
    });
    expect(partsOf(TOOL.createFeatureFlag, { key: 'a/b' }, [prod])).toEqual({
      declined: 'key: expected letters, digits, - and _ only',
    });
  });

  test('refuses an unknown tool, an undeclared argument, a change with nothing to change', () => {
    expect(partsOf('posthog__switch-project', {}, [prod])).toEqual({
      declined: "unknown tool 'posthog__switch-project'",
    });
    const extra = partsOf(TOOL.dashboardGet, { id: 7, project_id: '1' }, [prod]);
    expect('declined' in extra && extra.declined).toMatch(/project_id/);
    expect(partsOf(TOOL.updateFeatureFlag, { id: 3 }, [prod])).toEqual({
      declined: 'name, filters or active: nothing to change',
    });
  });
});

describe('executePosthog with mockFetch', () => {
  test('reads go to the region host and the mission project, with the bearer', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${US}/api/projects/12345/dashboards/7/`, body: { id: 7 } },
    ]);
    const result = await posthogPlugin.execute(ctx(fetch), TOOL.dashboardGet, { id: 7 });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({ id: 7 });
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer phx_test');
  });

  test('an EU account calls eu.posthog.com', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${REGION_HOSTS.eu}/api/projects/12345/feature_flags/?active=true`,
        body: { results: [] },
      },
    ]);
    await posthogPlugin.execute(ctx(fetch, [prod], 'eu'), TOOL.featureFlagGetAll, {
      active: true,
    });
    expect(fetch.calls).toHaveLength(1);
  });

  test('execute-sql posts a HogQL query and nothing else', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${US}/api/projects/12345/query/`, body: { results: [[1]] } },
    ]);
    await posthogPlugin.execute(ctx(fetch), TOOL.executeSql, { query: 'select 1' });
    expect(fetch.calls[0]!.json).toEqual({ query: { kind: 'HogQLQuery', query: 'select 1' } });
  });

  test('an annotation is created on the project, as a user note', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${US}/api/projects/12345/annotations/`, body: { id: 1 } },
    ]);
    await posthogPlugin.execute(ctx(fetch), TOOL.annotationCreate, {
      content: 'Release',
      date_marker: '2026-12-01T09:00:00Z',
    });
    expect(fetch.calls[0]!.json).toEqual({
      content: 'Release',
      date_marker: '2026-12-01T09:00:00Z',
      scope: 'project',
      creation_type: 'USR',
    });
  });

  test('a flag deletion is a soft delete, carrying the version when given', async () => {
    const fetch = mockFetch([
      { method: 'PATCH', url: `${US}/api/projects/12345/feature_flags/3/`, body: { id: 3 } },
    ]);
    await posthogPlugin.execute(ctx(fetch), TOOL.deleteFeatureFlag, { id: 3, version: 2 });
    expect(fetch.calls[0]!.json).toEqual({ deleted: true, version: 2 });
  });

  test('enable posts to the enable route', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${US}/api/projects/12345/feature_flags/3/enable/`, body: {} },
    ]);
    await posthogPlugin.execute(ctx(fetch), TOOL.featureFlagEnable, { id: 3 });
    expect(fetch.calls[0]!.json).toEqual({});
  });

  test('outside the mission, or with an unsafe id, nothing is sent', async () => {
    const fetch = mockFetch([]);
    const foreign = await posthogPlugin.execute(ctx(fetch), TOOL.dashboardsGetAll, {
      project: '67890',
    });
    expect(foreign.isError).toBe(true);
    for (const hostile of ['..', '%2e%2e', '../', '%2f']) {
      const result = await posthogPlugin.execute(ctx(fetch), TOOL.dashboardGet, { id: hostile });
      expect(result.isError).toBe(true);
    }
    expect(fetch.calls).toHaveLength(0);
  });

  test('a service failure is thrown typed', async () => {
    const fetch = mockFetch([{ url: /dashboards/, status: 401, body: { detail: 'no' } }]);
    await expect(
      posthogPlugin.execute(ctx(fetch), TOOL.dashboardsGetAll, {}),
    ).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 401 });
    const broken = mockFetch([{ url: /dashboards/, status: 503, body: {} }]);
    await expect(
      posthogPlugin.execute(ctx(broken), TOOL.dashboardsGetAll, {}),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 503 });
  });

  test('discoverResources lists the projects of each organization, passing over a forbidden one', async () => {
    const org1 = '0189aaaa-0000-4000-8000-000000000001';
    const org2 = '0189aaaa-0000-4000-8000-000000000002';
    const fetch = mockFetch([
      { url: `${US}/api/personal_api_keys/@current/`, body: { scoped_teams: [] } },
      {
        url: `${US}/api/users/@me/`,
        body: { email: 'me@acme.com', organizations: [{ id: org1 }, { id: org2 }] },
      },
      {
        url: `${US}/api/organizations/${org1}/projects/?limit=100`,
        body: { count: 1, results: [{ id: 12345, name: 'Acme web' }] },
      },
      { url: `${US}/api/organizations/${org2}/projects/?limit=100`, status: 403, body: {} },
    ]);
    expect(await posthogPlugin.discoverResources(ctx(fetch))).toEqual([
      { service: SERVICE_ID, ref: 'account', type: 'account', displayName: 'PostHog account' },
      {
        service: SERVICE_ID,
        ref: '12345',
        type: 'project',
        parent: 'account',
        displayName: 'Acme web',
      },
    ]);
  });

  test('a key limited to some projects lists those, never asking the organization (PostHog refuses it)', async () => {
    const org = '0189aaaa-0000-4000-8000-000000000001';
    const fetch = mockFetch([
      { url: `${US}/api/personal_api_keys/@current/`, body: { scoped_teams: [12345, 67890] } },
      {
        url: `${US}/api/users/@me/`,
        body: {
          organizations: [{ id: org }],
          organization: { id: org, teams: [{ id: 12345, name: 'Acme web' }] },
        },
      },
    ]);
    expect(await posthogPlugin.discoverResources(ctx(fetch))).toEqual([
      { service: SERVICE_ID, ref: 'account', type: 'account', displayName: 'PostHog account' },
      {
        service: SERVICE_ID,
        ref: '12345',
        type: 'project',
        parent: 'account',
        displayName: 'Acme web',
      },
      {
        service: SERVICE_ID,
        ref: '67890',
        type: 'project',
        parent: 'account',
        displayName: '67890',
      },
    ]);
    expect(fetch.calls.some((c) => c.url.includes('/organizations/'))).toBe(false);
  });

  const orgId = (i: number) => `0189aaaa-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const project = (id: number) => ({ id, name: `P${id}` });

  test('a project page with a next link: the list is flagged truncated, the read projects kept', async () => {
    const org = orgId(1);
    const fetch = mockFetch([
      { url: `${US}/api/personal_api_keys/@current/`, body: { scoped_teams: [] } },
      { url: `${US}/api/users/@me/`, body: { organizations: [{ id: org }] } },
      {
        url: `${US}/api/organizations/${org}/projects/?limit=${MAX_PROJECTS_PER_ORGANIZATION}`,
        body: {
          count: 101,
          next: `${US}/api/organizations/${org}/projects/?limit=100&offset=100`,
          results: [project(12345)],
        },
      },
    ]);
    const found = await posthogPlugin.discoverResources(ctx(fetch));
    expect(found).toMatchObject({ truncated: true });
    expect(discoveredList(found).resources.map((r) => r.ref)).toEqual(['account', '12345']);
  });

  test('more organizations than the cap: flagged truncated, only the first ones read', async () => {
    const orgs = Array.from({ length: MAX_ORGANIZATIONS + 1 }, (_, i) => ({ id: orgId(i + 1) }));
    const fetch = mockFetch([
      { url: `${US}/api/personal_api_keys/@current/`, body: { scoped_teams: [] } },
      { url: `${US}/api/users/@me/`, body: { organizations: orgs } },
      ...orgs.slice(0, MAX_ORGANIZATIONS).map((o, i) => ({
        url: `${US}/api/organizations/${o.id}/projects/?limit=${MAX_PROJECTS_PER_ORGANIZATION}`,
        body: { count: 1, next: null, results: [project(100 + i)] },
      })),
    ]);
    const found = await posthogPlugin.discoverResources(ctx(fetch));
    expect(found).toMatchObject({ truncated: true });
    expect(discoveredList(found).resources).toHaveLength(1 + MAX_ORGANIZATIONS);
  });

  test('a key limited to more projects than the cap: flagged truncated', async () => {
    const limited = Array.from({ length: MAX_PROJECTS_PER_ORGANIZATION + 1 }, (_, i) => 1000 + i);
    const fetch = mockFetch([
      { url: `${US}/api/personal_api_keys/@current/`, body: { scoped_teams: limited } },
      { url: `${US}/api/users/@me/`, body: { organizations: [] } },
    ]);
    const found = await posthogPlugin.discoverResources(ctx(fetch));
    expect(found).toMatchObject({ truncated: true });
    expect(discoveredList(found).resources).toHaveLength(1 + MAX_PROJECTS_PER_ORGANIZATION);
  });

  test('a list read to its end (next: null) is a plain list, no truncated flag', async () => {
    const org = orgId(1);
    const fetch = mockFetch([
      { url: `${US}/api/personal_api_keys/@current/`, body: { scoped_teams: [] } },
      { url: `${US}/api/users/@me/`, body: { organizations: [{ id: org }] } },
      {
        url: `${US}/api/organizations/${org}/projects/?limit=${MAX_PROJECTS_PER_ORGANIZATION}`,
        body: { count: 1, next: null, results: [project(12345)] },
      },
    ]);
    const found = await posthogPlugin.discoverResources(ctx(fetch));
    expect(Array.isArray(found)).toBe(true);
    expect(discoveredList(found).truncated).toBe(false);
  });
});
