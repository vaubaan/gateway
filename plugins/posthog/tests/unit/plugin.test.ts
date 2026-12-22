/**
 * The PostHog plugin : the SDK kit, the classifier and `execute` against
 * `mockFetch`. No test calls PostHog.
 */
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  catalogPathIssues,
  catalogPathNextTo,
  parseSlice,
  serializeSlice,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertNoWildcard,
  assertPluginWellFormed,
  assertSlicesOnDataModel,
  mockFetch,
  policyFromMacroActions,
  risksTouchedBy,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import { API_KEY_FIELD, REGION_FIELD, REGION_HOSTS, SERVICE_ID, TOOL } from '../../src/identity.ts';
import defaultExport, {
  EXAMPLE_PROD,
  EXAMPLE_STAGING,
  posthogCatalog,
  posthogPlugin as definedPlugin,
} from '../../src/index.ts';
import { classifyPosthog, namingProject, posthogPlugin } from './naming-project.ts';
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

const slices = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [prod],
): string[] => {
  const out = classifyPosthog(tool, args, resources);
  if ('denied' in out) throw new Error(out.denied);
  return out.slices.map(serializeSlice);
};

/** The plugin's split, as the host calls it, on a call that names its case's project. */
const partsOf = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [prod],
) => {
  return definedPlugin.parts(tool, namingProject(args, resources), resources);
};

const touched = (tool: string, args: Record<string, unknown>): string[] =>
  slices(tool, args)
    .flatMap((s) => [...risksTouchedBy(parseSlice(s), posthogCatalog.indexed)])
    .sort();

describe('posthog plugin — structural kit', () => {
  test('well-formed, no wildcard', () => {
    assertPluginWellFormed(posthogPlugin);
    assertNoWildcard(posthogPlugin);
  });

  test('every tool classifies to slices the catalog covers, never the fallback', () => {
    const report = assertCatalogCoverage(posthogPlugin);
    assertSlicesOnDataModel(posthogPlugin, posthogPlugin.examples, { resources: [prod] });
    expect(catalogPathIssues(posthogPlugin)).toEqual([]);
    const risks = posthogCatalog.catalog.risks;
    expect(report.risksTouched).toEqual(risks.filter((r) => !r.fallback).map((r) => r.id));
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('every permission its examples reach sits at the project, its group’s level: nothing at root', () => {
    assertLevelsMatchExamples(posthogPlugin);
    expect(posthogPlugin.paths.root.word.one).toBe('account');
    expect(new Set(posthogCatalog.catalog.macro_actions?.map((a) => a.level))).toEqual(
      new Set(['project']),
    );
  });

  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(posthogPlugin, posthogPlugin.examples, {
      resources: [prod],
      context: (fetch, resources) => ctx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(posthogPlugin.tools.length);
  });

  test('the catalog is read from a filesystem path next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url));
    expect(path).toBe(fileURLToPath(new URL('../../src/risk-catalog.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
    expect(posthogCatalog.catalog.risks.find((r) => r.fallback)?.id).toBe(
      `${SERVICE_ID}.uncategorized-write`,
    );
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

  test('macro-actions : at Careful, reads and saved analyses run, flags wait for a yes', () => {
    const policy = policyFromMacroActions(posthogPlugin, {
      read: 'careful',
      'query-events': 'careful',
      analyse: 'careful',
      flags: 'careful',
    });
    const gates = Object.fromEntries(policy.map((line) => [line.risk_id, line.gate]));
    expect(gates).toMatchObject({
      'posthog.read-analytics': 'auto',
      'posthog.analysis-write': 'auto',
      'posthog.flag-write': 'approval',
      'posthog.flag-delete': 'approval',
    });
    expect(Object.keys(gates)).not.toContain(`${SERVICE_ID}.uncategorized-write`);
  });
});

describe('classifyPosthog', () => {
  test('a read touches read-analytics only', () => {
    expect(slices(TOOL.dashboardGet, { id: 7 })).toEqual(['posthog.project[12345].dashboard[7].R']);
    for (const [tool, args] of [
      [TOOL.dashboardsGetAll, {}],
      [TOOL.insightQuery, { id: 42 }],
      [TOOL.featureFlagGetAll, {}],
      [TOOL.experimentGet, { id: 5 }],
      [TOOL.annotationsList, {}],
      [TOOL.errorIssue, { issueId: ISSUE }],
    ] as const) {
      expect(touched(tool, args), tool).toEqual(['posthog.read-analytics']);
    }
  });

  test('execute-sql touches read-events, never read-analytics', () => {
    expect(slices(TOOL.executeSql, { query: 'select 1' })).toEqual([
      'posthog.project[12345].events.R',
    ]);
    expect(touched(TOOL.executeSql, { query: 'select 1' })).toEqual(['posthog.read-events']);
  });

  test('saving an insight, a dashboard or an annotation touches analysis-write', () => {
    const date = '2026-12-01T09:00:00Z';
    expect(touched(TOOL.insightCreate, { name: 'n', query: { kind: 'x' } })).toEqual([
      'posthog.analysis-write',
    ]);
    expect(touched(TOOL.dashboardCreate, { name: 'n' })).toEqual(['posthog.analysis-write']);
    expect(touched(TOOL.annotationCreate, { content: 'c', date_marker: date })).toEqual([
      'posthog.analysis-write',
    ]);
  });

  test('an annotation is never asked on the organization : scope is not an argument', () => {
    const out = classifyPosthog(
      TOOL.annotationCreate,
      { content: 'c', date_marker: '2026-12-01T09:00:00Z', scope: 'organization' },
      [prod],
    );
    expect('denied' in out && out.denied).toMatch(/scope/);
  });

  test('a flag change touches flag-write ; a deletion flag-write and flag-delete', () => {
    for (const [tool, args] of [
      [TOOL.createFeatureFlag, { key: 'k' }],
      [TOOL.updateFeatureFlag, { id: 3, active: true }],
      [TOOL.featureFlagEnable, { id: 3 }],
      [TOOL.featureFlagDisable, { id: 3 }],
    ] as const) {
      expect(touched(tool, args), tool).toEqual(['posthog.flag-write']);
    }
    expect(slices(TOOL.deleteFeatureFlag, { id: 3 })).toEqual([
      'posthog.project[12345].flag[3].delete.W',
    ]);
    expect(touched(TOOL.deleteFeatureFlag, { id: 3 })).toEqual([
      'posthog.flag-delete',
      'posthog.flag-write',
    ]);
  });

  test('the project : always named, never deduced ; never one outside the mission', () => {
    expect(slices(TOOL.dashboardsGetAll, { project: '67890' }, [prod, staging])).toEqual([
      'posthog.project[67890].dashboard[*].R',
    ]);
    expect(slices(TOOL.dashboardsGetAll, { project: 67890 }, [prod, staging])).toEqual([
      'posthog.project[67890].dashboard[*].R',
    ]);
    const unknown = { denied: "'67890' is not a known project" };
    expect(classifyPosthog(TOOL.dashboardsGetAll, { project: '67890' }, [prod])).toEqual(unknown);
    const foreign: Resource = { service: 'other', ref: '67890', displayName: 'x' };
    expect(classifyPosthog(TOOL.dashboardsGetAll, { project: '67890' }, [prod, foreign])).toEqual(
      unknown,
    );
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
    expect(classifyPosthog('posthog__switch-project', {}, [prod])).toEqual({
      denied: "unknown tool 'posthog__switch-project'",
    });
    const extra = classifyPosthog(TOOL.dashboardGet, { id: 7, project_id: '1' }, [prod]);
    expect('denied' in extra && extra.denied).toMatch(/project_id/);
    expect(classifyPosthog(TOOL.updateFeatureFlag, { id: 3 }, [prod])).toEqual({
      denied: 'name, filters or active: nothing to change',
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
});
