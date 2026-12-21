/**
 * Mandatory test suite of the Railway plugin : the SDK kit, the
 * classifier on `Resource[]`, the credential spec, `execute`
 * and `discoverResources` against `mockFetch`. No network, ever.
 *
 * The per-tool slice shapes of the classifier are in `classify.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  UpstreamProtocolError,
  itemRefsOfSlice,
  levelsOfSlice,
  pluginIssues,
  serializeSlice,
  type AccountContext,
  type ExecuteContext,
  type ApiKeySecret,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  mockFetch,
  policyFromMacroActions,
  refusalText,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  RAILWAY_AGENT_HINT,
  RAILWAY_GRAPHQL_URL,
  RAILWAY_MCP_URL,
  classifyRailway,
  environmentsOf,
  railwayPlugin,
} from '../../src/index.ts';
import { PROJECT_ID_MISSING } from '../../src/classify.ts';
import { environmentResources, projectsOf } from '../../src/environments.ts';
import { railwayPaths } from '../../src/paths.ts';

// ─── Fixtures ────────────────────────────────────────────────────────────────

const PROJECT_STG = '00000000-0000-4000-8000-000000000001';
const PROJECT_PRD = '00000000-0000-4000-8000-000000000002';
const SERVICE = '00000000-0000-4000-8000-00000000000a';
const ENV_STG = '00000000-0000-4000-8000-0000000000e1';
const ENV_PRD = '00000000-0000-4000-8000-0000000000e2';

// The gateway passes ENVIRONMENT resources (`environmentResources`, ref `project:environment`):
// the plugin's `classify` and `execute` read their projects back (`projectsOf`).
/** The one environment of the project `api (staging)`. */
const [staging] = environmentResources({
  id: PROJECT_STG,
  name: 'api (staging)',
  environments: [{ id: ENV_STG, name: 'staging' }],
  services: [{ id: SERVICE, name: 'api' }],
}) as [Resource];
/** The one environment of the project `api (prod)`. */
const [prod] = environmentResources({
  id: PROJECT_PRD,
  name: 'api (prod)',
  environments: [{ id: ENV_PRD, name: 'production' }],
  services: [{ id: SERVICE, name: 'api' }],
}) as [Resource];
/**
 * A PROJECT view (what `classifyRailway` reads) whose environments discovery never stored:
 * no environment resource can carry it, so it is given to `classifyRailway` directly.
 */
const undiscovered: Resource = {
  service: 'railway',
  ref: PROJECT_STG,
  displayName: 'api',
};
const foreign: Resource = { service: 'vercel', ref: 'prj_1', displayName: 'other' };

const secret = (over: Partial<ApiKeySecret> = {}): ApiKeySecret => ({
  kind: 'api-key',
  fields: { api_token: 'rlwy_at' },
  metadata: {},
  ...over,
});

const connCtx = (
  fetch: typeof globalThis.fetch,
  over: Partial<AccountContext> = {},
): AccountContext => ({
  credential: secret(),
  fetch,
  ...over,
});

const execCtx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [staging],
): ExecuteContext => executeContextOf(underTest, { ...connCtx(fetch), resources });

/** An SSE-framed JSON-RPC answer, as mcp.railway.com sends it. */
function sseFrame(call: { json: unknown }, result: unknown): string {
  const id = (call.json as { id: number }).id;
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`;
}

// ─── Structural kit ──────────────────────────────────────────────────────────

/** Where a refusal points the agent : the list answers within the mission, naming nothing itself. */
const LIST_HINT_TEXT =
  'railway__list-projects lists the ones you can name, with their environments and services.';

describe('railway plugin — structural kit', () => {
  test('every permission its examples touch sits at its group’s level: root or the environment', () => {
    assertLevelsMatchExamples(railwayPlugin);
    expect(railwayPlugin.paths.root.word.one).toBe('workspace');
    const levels = Object.fromEntries(
      (railwayPlugin.catalog.macro_actions ?? []).map((a) => [a.id, a.level]),
    );
    expect(levels).toEqual({
      'browse-workspace': 'root',
      'create-projects': 'root',
      'ask-agent': 'root',
      watch: 'environment',
      deploy: 'environment',
      configure: 'environment',
    });
  });

  // A deploy spends compute (moderate cost) : row 2 since 2026-11-13, it asks
  // first at Careful on every environment and runs freely from Trusting on staging.
  test('a deploy, read as on prod, asks first up to Trusting and runs freely at Autonomous ; no agent', () => {
    const lines = policyFromMacroActions(railwayPlugin, {
      watch: 'careful',
      deploy: 'careful',
      configure: 'careful',
    });
    expect(lines.find((e) => e.risk_id === 'railway.deploy')?.gate).toBe('approval');
    const gateAt = (trustLevel: 'trusting' | 'autonomous') =>
      policyFromMacroActions(railwayPlugin, { deploy: trustLevel }).find(
        (e) => e.risk_id === 'railway.deploy',
      )?.gate;
    expect(gateAt('trusting')).toBe('approval');
    expect(gateAt('autonomous')).toBe('auto');
    expect(lines.some((e) => e.risk_id === 'railway.agent-action')).toBe(false);
    for (const e of lines) expect(e.quota).toBeGreaterThan(0);
  });

  // One table for the catalog coverage and for the identifier proof : the plugin's own
  // `examples` (`src/examples.ts`), each sample with its resources.
  const SAMPLES: ToolSamples = railwayPlugin.examples;

  test('every tool classifies to slices the catalog covers', () => {
    const report = assertCatalogCoverage(railwayPlugin);
    // Paths only : this model's cardinalities count instances, not how a slice names them.
    assertSlicesOnDataModel(railwayPlugin, SAMPLES, { resources: [staging], cardinalities: false });
    expect(report.toolsChecked).toBe(14);
    // A categorized write touches its entry alone (ADR
    // fallback-risk-only-when-uncategorized) : the nine specific risks, no fallback.
    expect(report.risksTouched).toEqual([
      'railway.read-account',
      'railway.read-runtime',
      'railway.read-logs',
      'railway.read-variables',
      'railway.deploy',
      'railway.upsert-variable',
      'railway.bulk-variables-replace',
      'railway.create-project',
      'railway.agent-action',
    ]);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  // What is executed is what was classified (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `classify` and
  // through `execute`. The finer cases are in this plugin's identifier tests.
  test('hostile identifiers are refused by classify and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(railwayPlugin, SAMPLES, {
      resources: [staging],
      context: (fetch, resources) => execCtx(fetch, resources),
      pathIdentifiers: {
        none: 'every call is one JSON-RPC POST to the MCP endpoint: identifiers travel in its body',
      },
    });
    expect(report.toolsChecked).toBe(14);
    // Found by running the samples : the arguments that are a segment of a request path.
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([]);
    // Whatever classify refused, execute sent nothing for.
    expect(report.refusedByClassify).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedByClassify);
  });
});

// ─── Classifier on Resource[] ────────────────────────────────────────────────

describe('the plugin classifier on environment resources', () => {
  // Through `railwayPlugin.classify`: the environments the gateway passes, their projects read back.
  const classify = (tool: string, args: Record<string, unknown>, resources: readonly Resource[]) =>
    railwayPlugin.classify(tool, args, resources);
  const slices = (
    tool: string,
    args: Record<string, unknown>,
    resources: readonly Resource[] = [staging],
  ) => {
    const out = classify(tool, args, resources);
    if ('denied' in out) throw new Error(out.denied);
    return out.slices.map(serializeSlice);
  };
  const denied = (
    tool: string,
    args: Record<string, unknown>,
    resources: readonly Resource[] = [staging],
  ) => {
    const out = classify(tool, args, resources);
    return 'denied' in out ? out.denied : `allowed with ${out.slices.length} slice(s)`;
  };

  /** One project holding a production and a staging environment: two resources. */
  const SHOP = '00000000-0000-4000-8000-000000000005';
  const SHOP_PRD = '00000000-0000-4000-8000-0000000000f1';
  const SHOP_STG = '00000000-0000-4000-8000-0000000000f2';
  const shop = environmentResources({
    id: SHOP,
    name: 'shop',
    environments: [
      { id: SHOP_PRD, name: 'production' },
      { id: SHOP_STG, name: 'staging' },
    ],
    services: [{ id: SERVICE, name: 'api' }],
  });

  test("a deploy naming a project's production names that environment's resource", () => {
    const out = classify(
      'railway__redeploy',
      { projectId: SHOP, serviceId: SERVICE, environmentId: SHOP_PRD },
      shop,
    );
    if ('denied' in out) throw new Error(out.denied);
    expect(out.slices.map(serializeSlice)).toEqual([
      `railway.project[${SHOP}].environment[${SHOP_PRD}].service[${SERVICE}].deployment.W`,
    ]);
    // The engine reads the ref `project:environment`: production's resource, not staging's.
    const prodRef = `${SHOP}:${SHOP_PRD}`;
    expect(shop.map((r) => r.ref)).toEqual([prodRef, `${SHOP}:${SHOP_STG}`]);
    expect(itemRefsOfSlice(railwayPaths, out.slices[0]!)).toContain(prodRef);
    expect(itemRefsOfSlice(railwayPaths, out.slices[0]!)).not.toContain(`${SHOP}:${SHOP_STG}`);
  });

  test('a deploy resolved from its environment alone names that environment too', () => {
    expect(slices('railway__accept-deploy', { environmentId: SHOP_STG }, shop)).toEqual([
      `railway.project[${SHOP}].environment[${SHOP_STG}].service[*].deployment.W`,
    ]);
  });

  test('a read naming no environment is refused; list-services names each environment (SDK 5.0)', () => {
    expect(denied('railway__get-status', { projectId: SHOP }, shop)).toMatch(
      /^environmentId: required — name the environment the call reads/,
    );
    const out = classify('railway__list-services', { projectId: SHOP }, shop);
    if ('denied' in out) throw new Error(out.denied);
    expect(out.slices.map(serializeSlice)).toEqual([
      `railway.project[${SHOP}].environment[${SHOP_PRD}].service[*].R`,
      `railway.project[${SHOP}].environment[${SHOP_STG}].service[*].R`,
    ]);
    // Each slice names one environment's resource: each label decides its own.
    expect(out.slices.map((s) => levelsOfSlice(railwayPaths, s, shop))).toEqual([
      ['environment'],
      ['environment'],
    ]);
    expect(itemRefsOfSlice(railwayPaths, out.slices[0]!)).toContain(`${SHOP}:${SHOP_PRD}`);
    expect(itemRefsOfSlice(railwayPaths, out.slices[1]!)).toContain(`${SHOP}:${SHOP_STG}`);
  });

  test('projectId is never deduced, even from the single Railway project ; other services are ignored', () => {
    expect(denied('railway__list-services', {}, [foreign, staging])).toBe(PROJECT_ID_MISSING);
    expect(
      slices('railway__list-services', { projectId: PROJECT_STG }, [foreign, staging]),
    ).toEqual([`railway.project[${PROJECT_STG}].environment[${ENV_STG}].service[*].R`]);
  });

  test('accept-deploy finds its project through the discovered environments', () => {
    expect(slices('railway__accept-deploy', { environmentId: ENV_PRD }, [staging, prod])).toEqual([
      `railway.project[${PROJECT_PRD}].environment[${ENV_PRD}].service[*].deployment.W`,
    ]);
  });

  test('accept-deploy with a single mission project still checks the environment belongs to it', () => {
    expect(slices('railway__accept-deploy', { environmentId: ENV_STG })).toEqual([
      `railway.project[${PROJECT_STG}].environment[${ENV_STG}].service[*].deployment.W`,
    ]);
    // ENV_PRD is an environment of a project the mission does not select.
    expect(denied('railway__accept-deploy', { environmentId: ENV_PRD })).toBe(
      `environmentId: '${ENV_PRD}' is not a known environment of one Railway project — ` +
        'pass an environmentId of one, or name the project in projectId (its id or its name) ; ' +
        `an environment created since appears once the account owner refreshes the resources. ${LIST_HINT_TEXT}`,
    );
    expect(
      denied('railway__accept-deploy', { projectId: PROJECT_STG, environmentId: ENV_PRD }),
    ).toBe(`environmentId: not an environment of railway project '${PROJECT_STG}'.`);
    expect(denied('railway__accept-deploy', {})).toBe(
      `environmentId: required, it is the only id the request carries to name the target. ${LIST_HINT_TEXT}`,
    );
    expect(denied('railway__accept-deploy', { environmentId: 42 })).toBe(
      'environmentId: malformed ref.',
    );
  });

  test('an explicit projectId does not exempt environmentId from the check', () => {
    const crossed = { projectId: PROJECT_STG, environmentId: ENV_PRD };
    const refusal = `environmentId: not an environment of railway project '${PROJECT_STG}'.`;
    expect(denied('railway__redeploy', { ...crossed, serviceId: SERVICE })).toBe(refusal);
    expect(denied('railway__list-variables', crossed)).toBe(refusal);
    expect(denied('railway__railway-agent', { ...crossed, message: 'hi' })).toBe(refusal);
    // Both projects in the mission : the pair must still agree.
    expect(denied('railway__list-variables', crossed, [staging, prod])).toBe(refusal);
  });

  test('a project without discovered environments accepts no environmentId', () => {
    // `classifyRailway` on a project view: no environment resource carries such a project.
    const deniedOn = (tool: string, args: Record<string, unknown>) => {
      const out = classifyRailway(tool, args, [undiscovered]);
      return 'denied' in out ? out.denied : `allowed with ${out.slices.length} slice(s)`;
    };
    const named = { projectId: undiscovered.ref };
    expect(deniedOn('railway__accept-deploy', { ...named, environmentId: ENV_STG })).toMatch(
      /^environmentId: the environments of railway project '.+' are unknown/,
    );
    expect(deniedOn('railway__list-variables', { ...named, environmentId: ENV_STG })).toMatch(
      /^environmentId: the environments of railway project '.+' are unknown/,
    );
    // `list-services` fans out to the project's environments: none known, refused too.
    expect(deniedOn('railway__list-services', named)).toMatch(
      /^railway__list-services: the environments of railway project '.+' are unknown/,
    );
  });

  test('a resource that names no project is not read: no Railway project is known', () => {
    const projectless: Resource = { ...staging, metadata: { environment: 'staging' } };
    expect(denied('railway__list-services', {}, [projectless])).toBe(PROJECT_ID_MISSING);
    expect(denied('railway__list-services', { projectId: PROJECT_STG }, [projectless])).toMatch(
      /is not a known Railway project/,
    );
  });

  test('refuses an unknown project, a missing target, a mission without Railway project, naming none', () => {
    const hint = LIST_HINT_TEXT;
    expect(denied('railway__list-services', { projectId: PROJECT_PRD })).toBe(
      `projectId: '${PROJECT_PRD}' is not a known Railway project; name one with projectId. ${LIST_HINT_TEXT}`,
    );
    expect(denied('railway__list-services', {}, [staging, prod])).toBe(PROJECT_ID_MISSING);
    // accept-deploy: what to pass instead, an environment of one of the projects or the project.
    expect(
      denied('railway__accept-deploy', { environmentId: 'unknown-env' }, [staging, prod]),
    ).toBe(
      "environmentId: 'unknown-env' is not a known environment of one Railway project — " +
        'pass an environmentId of one, or name the project in projectId (its id or its name) ; ' +
        `an environment created since appears once the account owner refreshes the resources. ${hint}`,
    );
    expect(denied('railway__accept-deploy', {}, [staging, prod])).toBe(
      `environmentId: required, it is the only id the request carries to name the target. ${hint}`,
    );
    expect(denied('railway__list-services', {}, [foreign])).toBe(PROJECT_ID_MISSING);
    expect(denied('railway__list-services', { projectId: 42 })).toBe(
      `projectId: malformed ref, and not the name of a known project. ${LIST_HINT_TEXT}`,
    );
  });

  test('refuses malformed identifiers instead of embedding them in a slice', () => {
    expect(
      denied('railway__get-logs', {
        projectId: PROJECT_STG,
        environmentId: ENV_STG,
        serviceId: 'a b',
      }),
    ).toBe('serviceId: malformed ref.');
    expect(
      denied('railway__upsert-variable', { projectId: PROJECT_STG, name: 'BAD,NAME', value: 'x' }),
    ).toBe('name: malformed variable name.');
    expect(
      denied('railway__upsert-variables', { projectId: PROJECT_STG, variables: { 'A]': '1' } }),
    ).toBe('variables: malformed variable name.');
  });

  test('account-level tools need no resource and carry no environment', () => {
    expect(slices('railway__whoami', {}, [])).toEqual(['railway.account[*].R']);
    expect(slices('railway__create-project', { name: 'x' }, [])).toEqual([
      'railway.account[*].project.W',
    ]);
    expect(denied('railway__nope', {}, [])).toBe("unknown railway tool 'railway__nope'.");
  });

  test('environmentsOf tolerates missing or malformed metadata (on a project view)', () => {
    expect(environmentsOf(undiscovered)).toEqual([]);
    expect(environmentsOf({ ...undiscovered, metadata: { environments: 'nope' } })).toEqual([]);
    expect(
      environmentsOf({
        ...undiscovered,
        metadata: {
          services: [{ id: SERVICE, name: 'api' }],
          environments: [{ id: 1 }, { id: 'e', name: 'n' }],
        },
      }),
    ).toEqual([{ id: 'e', name: 'n' }]);
  });
});

// ─── Environments as resources ───────────────────────────────────────────────

describe('railway environments as resources', () => {
  const SHOP = '00000000-0000-4000-8000-000000000005';
  const SHOP_PRD = '00000000-0000-4000-8000-0000000000f1';
  const SHOP_STG = '00000000-0000-4000-8000-0000000000f2';
  const facts = {
    id: SHOP,
    name: 'shop',
    environments: [
      { id: SHOP_PRD, name: 'production' },
      { id: SHOP_STG, name: 'staging' },
    ],
    services: [{ id: SERVICE, name: 'api' }],
  };

  test('environmentResources gives one resource per environment, ref project:environment', () => {
    const environments = [
      { id: SHOP_PRD, name: 'production' },
      { id: SHOP_STG, name: 'staging' },
    ];
    const metadata = (environment: string) => ({
      project: { id: SHOP, name: 'shop' },
      environment,
      environments,
      services: [{ id: SERVICE, name: 'api' }],
    });
    expect(environmentResources(facts)).toEqual([
      {
        service: 'railway',
        ref: `${SHOP}:${SHOP_PRD}`,
        displayName: 'shop/production',
        level: 'environment',
        type: 'environment',
        parent: SHOP,
        fields: { environment: 'production' },
        metadata: metadata('production'),
      },
      {
        service: 'railway',
        ref: `${SHOP}:${SHOP_STG}`,
        displayName: 'shop/staging',
        level: 'environment',
        type: 'environment',
        parent: SHOP,
        fields: { environment: 'staging' },
        metadata: metadata('staging'),
      },
    ]);
  });

  test('services not recorded stay unknown: the refusal asks the owner to refresh', () => {
    // An environment discovered before services were recorded: no `services` key at all.
    const { services: _unrecorded, ...facts } = staging.metadata as Record<string, unknown>;
    const noServices: Resource = { ...staging, metadata: facts };
    const out = railwayPlugin.classify(
      'railway__redeploy',
      { projectId: PROJECT_STG, environmentId: ENV_STG, serviceId: SERVICE },
      [noServices],
    );
    expect('denied' in out ? out.denied : 'allowed').toMatch(/refresh the resources/);
    expect(projectsOf([noServices])[0]?.metadata).not.toHaveProperty('services');
    // Recorded, even empty, they are known: the service is simply not one of them.
    const none: Resource = { ...staging, metadata: { ...facts, services: [] } };
    const known = railwayPlugin.classify(
      'railway__redeploy',
      { projectId: PROJECT_STG, environmentId: ENV_STG, serviceId: SERVICE },
      [none],
    );
    expect('denied' in known ? known.denied : 'allowed').toMatch(
      /not a service of railway project/,
    );
  });

  test('projectsOf groups the environments of one project into one project view', () => {
    const projectless: Resource = { service: 'railway', ref: 'x', displayName: 'x', metadata: {} };
    expect(projectsOf([...environmentResources(facts), projectless, staging, foreign])).toEqual([
      {
        service: 'railway',
        ref: SHOP,
        displayName: 'shop',
        metadata: { environments: facts.environments, services: facts.services },
      },
      {
        service: 'railway',
        ref: PROJECT_STG,
        displayName: 'api (staging)',
        metadata: {
          environments: [{ id: ENV_STG, name: 'staging' }],
          services: [{ id: SERVICE, name: 'api' }],
        },
      },
    ]);
    // A resource with no project in its metadata is skipped, not turned into a project.
    expect(projectsOf([projectless])).toEqual([]);
  });

  test('the plugin loads with its paths: environment granted, qualified by project', () => {
    expect(pluginIssues(railwayPlugin)).toEqual([]);
    expect(railwayPlugin.paths).toBe(railwayPaths);
    expect(railwayPaths.grant).toEqual(['environment']);
    expect(railwayPaths.levels.find((l) => l.entity === 'environment')?.qualifiedBy).toBe(
      'project',
    );
    expect(railwayPaths.ruleFields).toEqual([
      expect.objectContaining({ name: 'environment', from: { metadata: 'environment' } }),
    ]);
  });

  test("the production-apart preset puts an environment named production in 'prod'", () => {
    const preset = railwayPaths.presets?.find((p) => p.id === 'production-apart');
    expect(preset?.rules[0]).toEqual({
      label: 'prod',
      operator: 'and',
      when: [{ field: 'environment', glob: 'production' }],
    });
    // The field it tests is what each environment resource carries.
    const [prodEnv, stagingEnv] = environmentResources(facts);
    expect(prodEnv?.metadata?.environment).toBe('production');
    expect(stagingEnv?.metadata?.environment).toBe('staging');
  });
});

// ─── Credential spec ─────────────────────────────────────────────────────────

describe('railway credential', () => {
  test('a workspace or account token pasted by hand, the one way of connecting', () => {
    expect(railwayPlugin.credential).toMatchObject({ kind: 'api-key', label: 'workspace token' });
    expect('refresh' in railwayPlugin).toBe(false);
  });
});

// ─── execute ─────────────────────────────────────────────────────────────────

describe('executeRailway with mockFetch', () => {
  test('forwards tools/call to mcp.railway.com with the stripped name and the Bearer', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: RAILWAY_MCP_URL,
        headers: { 'content-type': 'text/event-stream' },
        respond: (c) => sseFrame(c, { content: [{ type: 'text', text: '[{"id":"s1"}]' }] }),
      },
    ]);
    const result = await railwayPlugin.execute(execCtx(fetch), 'railway__list-services', {
      projectId: PROJECT_STG,
    });
    expect(result).toEqual({ content: [{ type: 'text', text: '[{"id":"s1"}]' }] });
    const call = fetch.calls[0]!;
    expect(call.headers.authorization).toBe('Bearer rlwy_at');
    expect(call.headers['mcp-protocol-version']).toBe('2025-06-18');
    expect(call.json).toMatchObject({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'list-services', arguments: { projectId: PROJECT_STG } },
    });
  });

  test('never fills projectId from the single mission project ; sends the project an environment names', async () => {
    const fetch = mockFetch([
      {
        url: RAILWAY_MCP_URL,
        respond: (c) => sseFrame(c, { content: [{ type: 'text', text: 'ok' }] }),
      },
    ]);
    expect(
      await refusalText(railwayPlugin.execute(execCtx(fetch), 'railway__list-services', {})),
    ).toBe(PROJECT_ID_MISSING);
    expect(fetch.calls).toHaveLength(0);
    // accept-deploy has no projectId in its schema : arguments are forwarded untouched.
    await railwayPlugin.execute(execCtx(fetch), 'railway__accept-deploy', {
      environmentId: ENV_STG,
    });
    expect((fetch.calls[0]!.json as { params: { arguments: unknown } }).params.arguments).toEqual({
      environmentId: ENV_STG,
    });
  });

  test('requires projectId when the mission touches several projects, naming none', async () => {
    const never = mockFetch([]);
    expect(
      await refusalText(
        railwayPlugin.execute(execCtx(never, [staging, prod]), 'railway__list-services', {}),
      ),
    ).toBe(PROJECT_ID_MISSING);
  });

  test('appends the staged-changes hint to railway-agent answers', async () => {
    const fetch = mockFetch([
      {
        url: RAILWAY_MCP_URL,
        respond: (c) => sseFrame(c, { content: [{ type: 'text', text: 'Deployment triggered.' }] }),
      },
    ]);
    const result = await railwayPlugin.execute(execCtx(fetch), 'railway__railway-agent', {
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      message: 'deploy',
    });
    expect(result.content).toEqual([
      { type: 'text', text: 'Deployment triggered.' },
      { type: 'text', text: RAILWAY_AGENT_HINT },
    ]);
  });

  test('a JSON-RPC error frame, in a bare JSON body too, is an UpstreamProtocolError', async () => {
    const fetch = mockFetch([
      {
        url: RAILWAY_MCP_URL,
        respond: (c) => ({
          jsonrpc: '2.0',
          id: (c.json as { id: number }).id,
          error: { code: -32602, message: 'invalid args' },
        }),
      },
    ]);
    const run = railwayPlugin.execute(execCtx(fetch), 'railway__get-status', {
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
    });
    await expect(run).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(run).rejects.toThrow(/-32602: invalid args/);
  });

  test('an MCP answer that is not a tool result is an UpstreamProtocolError', async () => {
    const fetch = mockFetch([{ url: RAILWAY_MCP_URL, respond: (c) => sseFrame(c, { rows: [] }) }]);
    await expect(
      railwayPlugin.execute(execCtx(fetch), 'railway__whoami', {}),
    ).rejects.toBeInstanceOf(UpstreamProtocolError);
  });

  test('the MCP server is stateless : a 400 is thrown as it is, no session is opened', async () => {
    const fetch = mockFetch([{ url: RAILWAY_MCP_URL, status: 400, body: 'bad request' }]);
    await expect(
      railwayPlugin.execute(execCtx(fetch), 'railway__whoami', {}),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 400 });
    expect(fetch.calls).toHaveLength(1);
  });

  test('401 from the MCP server becomes UpstreamAuthError', async () => {
    const fetch = mockFetch([{ url: RAILWAY_MCP_URL, status: 401, body: 'Unauthorized' }]);
    await expect(
      railwayPlugin.execute(execCtx(fetch), 'railway__whoami', {}),
    ).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 401 });
  });

  test('variable tools go to GraphQL and return the data as text', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: RAILWAY_GRAPHQL_URL,
        respond: (c) => {
          const q = (c.json as { query: string }).query;
          if (q.includes('query variables'))
            return { data: { variables: { DATABASE_URL: 'pg://' } } };
          if (q.includes('variableUpsert')) return { data: { variableUpsert: true } };
          if (q.includes('variableCollectionUpsert'))
            return { data: { variableCollectionUpsert: true } };
          if (q.includes('variableDelete')) return { data: { variableDelete: true } };
          return { errors: [{ message: 'unexpected query' }] };
        },
      },
    ]);
    const ctx = execCtx(fetch);
    const listed = await railwayPlugin.execute(ctx, 'railway__list-variables', {
      environmentId: ENV_STG,
    });
    expect(JSON.parse((listed.content[0] as { text: string }).text)).toEqual({
      DATABASE_URL: 'pg://',
    });
    expect((fetch.calls[0]!.json as { variables: unknown }).variables).toEqual({
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      serviceId: null,
      unrendered: false,
    });

    const upserted = await railwayPlugin.execute(ctx, 'railway__upsert-variable', {
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      name: 'API_KEY',
      value: 'k1',
    });
    expect(JSON.parse((upserted.content[0] as { text: string }).text)).toEqual({ ok: true });
    expect((fetch.calls[1]!.json as { variables: { input: unknown } }).variables.input).toEqual({
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      name: 'API_KEY',
      value: 'k1',
    });

    await railwayPlugin.execute(ctx, 'railway__upsert-variables', {
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      variables: { A: '1' },
      replace: true,
    });
    expect(
      (fetch.calls[2]!.json as { variables: { input: { replace: boolean } } }).variables.input
        .replace,
    ).toBe(true);

    await railwayPlugin.execute(ctx, 'railway__delete-variable', {
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      name: 'OLD',
    });
    expect((fetch.calls[3]!.json as { query: string }).query).toContain('mutation variableDelete');
    for (const c of fetch.calls) expect(c.headers.authorization).toBe('Bearer rlwy_at');
  });

  test('an SSE-framed JSON-RPC error surfaces too', async () => {
    const fetch = mockFetch([
      {
        url: RAILWAY_MCP_URL,
        headers: { 'content-type': 'text/event-stream' },
        respond: (c) =>
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: '2.0',
            id: (c.json as { id: number }).id,
            error: { code: -32602, message: 'invalid args' },
          })}\n\n`,
      },
    ]);
    await expect(
      railwayPlugin.execute(execCtx(fetch), 'railway__get-status', {
        projectId: PROJECT_STG,
        environmentId: ENV_STG,
      }),
    ).rejects.toBeInstanceOf(UpstreamProtocolError);
  });

  test('bulk upsert and delete send the whole input, undefined fields stripped', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: RAILWAY_GRAPHQL_URL,
        respond: (c) =>
          (c.json as { query: string }).query.includes('variableCollectionUpsert')
            ? { data: { variableCollectionUpsert: true } }
            : { data: { variableDelete: true } },
      },
    ]);
    const ctx = execCtx(fetch);
    await railwayPlugin.execute(ctx, 'railway__upsert-variables', {
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      serviceId: SERVICE,
      variables: { A: '1', B: '2' },
      replace: true,
    });
    const bulk = fetch.calls[0]!.json as { query: string; variables: { input: unknown } };
    expect(bulk.query).toContain('mutation variableCollectionUpsert');
    expect(bulk.variables.input).toEqual({
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      serviceId: SERVICE,
      variables: { A: '1', B: '2' },
      replace: true,
    });

    await railwayPlugin.execute(ctx, 'railway__delete-variable', {
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      name: 'OLD_KEY',
    });
    const del = fetch.calls[1]!.json as { query: string; variables: { input: unknown } };
    expect(del.query).toContain('mutation variableDelete');
    expect(del.variables.input).toEqual({
      projectId: PROJECT_STG,
      environmentId: ENV_STG,
      name: 'OLD_KEY',
    });
  });

  test('GraphQL errors are an UpstreamProtocolError naming the operation ; a 401 an UpstreamAuthError', async () => {
    const errors = mockFetch([
      {
        url: RAILWAY_GRAPHQL_URL,
        body: { errors: [{ message: 'project not found' }] },
      },
    ]);
    const failed = railwayPlugin.execute(execCtx(errors), 'railway__list-variables', {
      environmentId: ENV_STG,
    });
    await expect(failed).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(failed).rejects.toThrow('Railway GraphQL variables: project not found');
    const denied = mockFetch([{ url: RAILWAY_GRAPHQL_URL, status: 401, body: 'Unauthorized' }]);
    await expect(
      railwayPlugin.execute(execCtx(denied), 'railway__list-variables', { environmentId: ENV_STG }),
    ).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 401 });
  });

  test('a GraphQL answer without data, or of the wrong shape, is an UpstreamProtocolError', async () => {
    const list = { environmentId: ENV_STG };
    const write = { environmentId: ENV_STG, name: 'API_KEY', value: 'k1' };
    for (const [tool, args, body] of [
      ['railway__list-variables', list, { data: null }],
      ['railway__list-variables', list, { data: { variables: 'DATABASE_URL=pg://' } }],
      ['railway__upsert-variable', write, { data: { variableUpsert: 'yes' } }],
      ['railway__list-variables', list, 'not json'],
    ] as const) {
      const fetch = mockFetch([{ url: RAILWAY_GRAPHQL_URL, body }]);
      await expect(
        railwayPlugin.execute(execCtx(fetch), tool, args),
        `${tool} ${JSON.stringify(body)}`,
      ).rejects.toBeInstanceOf(UpstreamProtocolError);
    }
  });

  test('unknown tool → isError result ; wrong credential kind → CredentialKindMismatch', async () => {
    const never = mockFetch([]);
    expect(await refusalText(railwayPlugin.execute(execCtx(never), 'railway__nope', {}))).toBe(
      "unknown tool 'railway__nope'",
    );
    await expect(
      railwayPlugin.execute(
        {
          ...execCtx(never),
          // api-key is the pasted account token, a declared way; an SSH key is not.
          credential: {
            kind: 'ssh-key',
            privateKeyPem: 'k',
            publicKey: 'p',
            fields: {},
            metadata: {},
          },
        },
        'railway__list-variables',
        { projectId: PROJECT_STG, environmentId: ENV_STG },
      ),
    ).rejects.toMatchObject({ name: 'CredentialKindMismatch' });
    expect(never.calls).toHaveLength(0);
  });
});

// ─── The mission's projects, found by the agent ──────────────────────────────

describe("an agent finds its mission's projects", () => {
  const argsOf = (fetch: ReturnType<typeof mockFetch>, i = 0) =>
    (fetch.calls[i]!.json as { params: { arguments: unknown } }).params.arguments;
  const answering = () =>
    mockFetch([
      {
        url: RAILWAY_MCP_URL,
        respond: (c) => sseFrame(c, { content: [{ type: 'text', text: 'ok' }] }),
      },
    ]);
  const PROJECT_OTHER = '00000000-0000-4000-8000-000000000003';
  const [twin] = environmentResources({
    id: PROJECT_OTHER,
    name: 'api (staging)',
    environments: [{ id: ENV_PRD, name: 'production' }],
    services: [{ id: SERVICE, name: 'api' }],
  }) as [Resource];

  test('list-projects answers the mission projects from the resources, no request, others left out', async () => {
    const never = mockFetch([]);
    const result = await railwayPlugin.execute(
      execCtx(never, [staging, prod, foreign]),
      'railway__list-projects',
      {},
    );
    expect(never.calls).toHaveLength(0);
    const answer = JSON.parse((result.content[0] as { text: string }).text) as {
      projects: unknown[];
      note: string;
    };
    expect(answer.projects).toEqual([
      {
        id: PROJECT_STG,
        name: 'api (staging)',
        environments: [{ id: ENV_STG, name: 'staging' }],
        services: [{ id: SERVICE, name: 'api' }],
      },
      {
        id: PROJECT_PRD,
        name: 'api (prod)',
        environments: [{ id: ENV_PRD, name: 'production' }],
        services: [{ id: SERVICE, name: 'api' }],
      },
    ]);
    expect(answer.note).toMatch(/left out/);
    const declared = railwayPlugin.tools.find((t) => t.name === 'railway__list-projects')!;
    expect(declared.description).toMatch(/only the Railway projects of the mission/);
  });

  test('an account-level tool takes no projectId: refused, never forwarded unread', async () => {
    const never = mockFetch([]);
    for (const tool of ['railway__list-projects', 'railway__whoami']) {
      expect(railwayPlugin.classify(tool, { projectId: PROJECT_STG }, [staging])).toEqual({
        denied: `projectId: not an argument of '${tool}' — nothing classifies it, so it is not sent.`,
      });
      expect(
        await refusalText(railwayPlugin.execute(execCtx(never), tool, { projectId: PROJECT_STG })),
      ).toMatch(/^projectId: not an argument/);
    }
    expect(never.calls).toHaveLength(0);
  });

  test('projectId takes the exact name; the slice and the request carry the id', async () => {
    const out = railwayPlugin.classify('railway__list-services', { projectId: 'api (prod)' }, [
      staging,
      prod,
    ]);
    expect('slices' in out && out.slices.map(serializeSlice)).toEqual([
      `railway.project[${PROJECT_PRD}].environment[${ENV_PRD}].service[*].R`,
    ]);
    const fetch = answering();
    await railwayPlugin.execute(execCtx(fetch, [staging, prod]), 'railway__list-services', {
      projectId: 'api (prod)',
    });
    expect(argsOf(fetch)).toEqual({ projectId: PROJECT_PRD });
    // The GraphQL tools too.
    expect(
      railwayPlugin.classify(
        'railway__list-variables',
        { projectId: 'api (prod)', environmentId: ENV_PRD },
        [staging, prod],
      ),
    ).toHaveProperty('slices');
  });

  test('a name is matched exactly, never loosely', () => {
    for (const projectId of ['API (PROD)', 'api', 'api (prod) ', 'prod']) {
      const out = railwayPlugin.classify('railway__list-services', { projectId }, [staging, prod]);
      // Refused, repeating only what the agent gave, and naming no project of the mission.
      expect('denied' in out && out.denied, projectId).toMatch(
        /is not a known Railway project|malformed ref/,
      );
      expect('denied' in out && out.denied, projectId).not.toMatch(/api \(staging\)/);
    }
  });

  test('a name two mission projects share asks for the id', async () => {
    const out = railwayPlugin.classify('railway__list-services', { projectId: 'api (staging)' }, [
      staging,
      twin,
    ]);
    expect(out).toEqual({
      denied: `projectId: 'api (staging)' names more than one Railway project; name it by its id. ${LIST_HINT_TEXT}`,
    });
    // The id still reaches either.
    expect(
      railwayPlugin.classify('railway__list-services', { projectId: PROJECT_OTHER }, [
        staging,
        twin,
      ]),
    ).toHaveProperty('slices');
    const never = mockFetch([]);
    expect(
      await refusalText(
        railwayPlugin.execute(execCtx(never, [staging, twin]), 'railway__list-services', {
          projectId: 'api (staging)',
        }),
      ),
    ).toMatch(/names more than one Railway project; name it by its id/);
    expect(never.calls).toHaveLength(0);
  });

  test('accept-deploy declares projectId to the agent; it routes, the environment stays bound, it is not sent', async () => {
    const declared = railwayPlugin.tools.find((t) => t.name === 'railway__accept-deploy')!;
    expect(Object.keys(declared.inputSchema.properties ?? {})).toContain('projectId');
    expect(declared.inputSchema.required).toEqual(['environmentId']);

    const fetch = answering();
    await railwayPlugin.execute(execCtx(fetch, [staging, prod]), 'railway__accept-deploy', {
      projectId: 'api (prod)',
      environmentId: ENV_PRD,
    });
    expect(argsOf(fetch)).toEqual({ environmentId: ENV_PRD });

    // The named project does not own the environment: refused, nothing sent.
    const never = mockFetch([]);
    const crossed = { projectId: 'api (staging)', environmentId: ENV_PRD };
    expect(railwayPlugin.classify('railway__accept-deploy', crossed, [staging, prod])).toEqual({
      denied: `environmentId: not an environment of railway project '${PROJECT_STG}'.`,
    });
    expect(
      await refusalText(
        railwayPlugin.execute(execCtx(never, [staging, prod]), 'railway__accept-deploy', crossed),
      ),
    ).toMatch(/^environmentId: not an environment/);
    expect(never.calls).toHaveLength(0);
  });

  test('every project-scoped tool declares projectId, naming the id or the name', () => {
    for (const tool of railwayPlugin.tools) {
      const props = tool.inputSchema.properties ?? {};
      if (
        ['railway__whoami', 'railway__list-projects', 'railway__create-project'].includes(tool.name)
      ) {
        expect(props, tool.name).not.toHaveProperty('projectId');
      } else {
        expect((props.projectId as { description: string }).description, tool.name).toMatch(
          /its id \(UUID\) or its name/,
        );
      }
    }
  });

  test('a refusal names and counts no project, however many the account holds', () => {
    const many: Resource[] = Array.from({ length: 12 }, (_, i) =>
      environmentResources({
        id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`,
        name: `p${i}`,
        environments: [{ id: ENV_STG, name: 'staging' }],
        services: [],
      }),
    ).flat();
    const out = railwayPlugin.classify('railway__list-services', {}, many);
    const text = 'denied' in out ? out.denied : '';
    expect(text).toBe(PROJECT_ID_MISSING);
    expect(text).not.toMatch(/p\d|12/);
  });
});

// ─── discoverResources ───────────────────────────────────────────────────────

describe('discoverRailwayResources', () => {
  const page = (
    projects: Array<{
      id: string;
      name: string;
      envs: Array<[string, string]>;
      services?: Array<[string, string]>;
    }>,
    next: string | null,
  ) => ({
    data: {
      projects: {
        edges: projects.map((p) => ({
          node: {
            id: p.id,
            name: p.name,
            environments: { edges: p.envs.map(([id, name]) => ({ node: { id, name } })) },
            // The second project answers without the account at all : read as "no service".
            ...(p.services
              ? { services: { edges: p.services.map(([id, name]) => ({ node: { id, name } })) } }
              : {}),
          },
        })),
        pageInfo: { hasNextPage: next !== null, endCursor: next },
      },
    },
  });

  test('maps each environment of each project to a resource, following the cursor', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: RAILWAY_GRAPHQL_URL,
        respond: (c) => {
          const sent = c.json as {
            query: string;
            variables: { after: string | null; first: number };
          };
          // A token account asks the account's workspaces after its own projects.
          if (sent.query.includes('vaubaanWorkspaces')) return { data: { me: { workspaces: [] } } };
          const vars = sent.variables;
          expect(vars.first).toBe(100);
          return vars.after === null
            ? page(
                [
                  {
                    id: PROJECT_STG,
                    name: 'api',
                    envs: [
                      [ENV_STG, 'staging'],
                      [ENV_PRD, 'production'],
                    ],
                    services: [[SERVICE, 'api']],
                  },
                ],
                'c1',
              )
            : page([{ id: PROJECT_PRD, name: 'web', envs: [] }], null);
        },
      },
    ]);
    const resources = await railwayPlugin.discoverResources(connCtx(fetch));
    // One resource per environment; `web` has none: its project alone (SDK 6).
    const environments = [
      { id: ENV_STG, name: 'staging' },
      { id: ENV_PRD, name: 'production' },
    ];
    const metadata = (environment: string) => ({
      project: { id: PROJECT_STG, name: 'api' },
      environment,
      environments,
      services: [{ id: SERVICE, name: 'api' }],
    });
    // SDK 6: the account, the root, then the project under it and its environments under it.
    expect(resources).toEqual([
      { service: 'railway', ref: 'account', displayName: 'Railway account', type: 'account' },
      {
        service: 'railway',
        ref: PROJECT_STG,
        displayName: 'api',
        type: 'project',
        parent: 'account',
      },
      {
        service: 'railway',
        ref: `${PROJECT_STG}:${ENV_STG}`,
        displayName: 'api/staging',
        level: 'environment',
        type: 'environment',
        parent: PROJECT_STG,
        fields: { environment: 'staging' },
        metadata: metadata('staging'),
      },
      {
        service: 'railway',
        ref: `${PROJECT_STG}:${ENV_PRD}`,
        displayName: 'api/production',
        level: 'environment',
        type: 'environment',
        parent: PROJECT_STG,
        fields: { environment: 'production' },
        metadata: metadata('production'),
      },
      {
        service: 'railway',
        ref: PROJECT_PRD,
        displayName: 'web',
        type: 'project',
        parent: 'account',
      },
    ]);
    // The services are asked for with the projects : what a `serviceId` is bound to.
    expect((fetch.calls[0]!.json as { query: string }).query).toMatch(
      /services\s*\{\s*edges\s*\{\s*node\s*\{\s*id\s+name/,
    );
    // Two pages of projects, then the account's workspaces.
    expect(fetch.calls).toHaveLength(3);
    expect((fetch.calls[1]!.json as { variables: { after: string } }).variables.after).toBe('c1');
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer rlwy_at');
  });

  test('stops after the paging cap even when the service keeps answering hasNextPage', async () => {
    const fetch = mockFetch([
      {
        url: RAILWAY_GRAPHQL_URL,
        respond: (c) =>
          (c.json as { query: string }).query.includes('vaubaanWorkspaces')
            ? { data: { me: { workspaces: [] } } }
            : page([{ id: PROJECT_STG, name: 'p', envs: [[ENV_STG, 'staging']] }], 'more'),
      },
    ]);
    const resources = await railwayPlugin.discoverResources(connCtx(fetch));
    // Five pages of projects, then the account's workspaces (none).
    expect(fetch.calls).toHaveLength(6);
    // The root, then five times a project and its one environment.
    expect(resources).toHaveLength(11);
  });

  test('401 becomes UpstreamAuthError', async () => {
    const fetch = mockFetch([{ url: RAILWAY_GRAPHQL_URL, status: 401, body: 'Unauthorized' }]);
    await expect(railwayPlugin.discoverResources(connCtx(fetch))).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });
  });

  test('a page of the wrong shape, or a project id outside the grammar, is an UpstreamProtocolError', async () => {
    for (const body of [
      { data: { projects: { edges: [{ node: { id: PROJECT_STG } }] } } },
      { data: { projects: { edges: 'none' } } },
      page([{ id: 'not/an/id', name: 'p', envs: [] }], null),
    ]) {
      const fetch = mockFetch([{ url: RAILWAY_GRAPHQL_URL, body }]);
      await expect(
        railwayPlugin.discoverResources(connCtx(fetch)),
        JSON.stringify(body),
      ).rejects.toBeInstanceOf(UpstreamProtocolError);
    }
  });
});
