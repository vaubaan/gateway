/**
 * Mandatory test suite of the Railway plugin : the SDK kit, the
 * split on `Resource[]` and its refusals, the credential spec, `execute`
 * and `discoverResources` against `mockFetch`. No network, ever.
 *
 * The parts of each tool are in `sdk6.test.ts` and `policy.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  UpstreamProtocolError,
  discoveredList,
  pluginIssues,
  type AccountContext,
  type ExecuteContext,
  type ApiKeySecret,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  mockFetch,
  refusalText,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  ACCOUNT_RESOURCE,
  ACTION,
  RAILWAY_AGENT_HINT,
  RAILWAY_GRAPHQL_URL,
  RAILWAY_MCP_URL,
  environmentsOf,
  railwayPlugin,
  railwayResourceTypes,
} from '../../src/index.ts';
import { PROJECT_ID_MISSING } from '../../src/call.ts';
import { ENVIRONMENT_FIELD, environmentResources, projectsOf } from '../../src/environments.ts';

// ─── Fixtures ────────────────────────────────────────────────────────────────

const PROJECT_STG = '00000000-0000-4000-8000-000000000001';
const PROJECT_PRD = '00000000-0000-4000-8000-000000000002';
const SERVICE = '00000000-0000-4000-8000-00000000000a';
const ENV_STG = '00000000-0000-4000-8000-0000000000e1';
const ENV_PRD = '00000000-0000-4000-8000-0000000000e2';

// The gateway passes ENVIRONMENT resources (`environmentResources`, ref `project:environment`):
// the plugin's `parts` and `execute` read their projects back (`projectsOf`).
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
/** A PROJECT view (what `projectsOf` gives back) whose environments discovery never stored. */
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

/** The plugin's split, as the host calls it: the account's root, then the resources given. */
const split = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [staging],
) => railwayPlugin.parts(tool, args, [ACCOUNT_RESOURCE, ...resources]);

/** Each part of a call as `<resource> <action>`; a refusal throws. */
const partsOf = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [staging],
): string[] => {
  const out = split(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => `${p.resource} ${p.action}`);
};

/** The refusal of a call, or how many parts it split into. */
const declined = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [staging],
): string => {
  const out = split(tool, args, resources);
  return 'declined' in out ? out.declined : `split into ${out.parts.length} part(s)`;
};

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
  // One table for the identifier proof : the plugin's own `examples` (`src/examples.ts`),
  // each sample with its resources.
  const SAMPLES: ToolSamples = railwayPlugin.examples;

  // What is executed is what was split (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `parts` and
  // through `execute`. The finer cases are in this plugin's identifier tests.
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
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
    // Whatever the split refused, execute sent nothing for.
    expect(report.refusedBySplit).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });
});

// ─── The split on Resource[] ─────────────────────────────────────────────────

describe('the plugin split on environment resources', () => {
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
    // The ref `project:environment`: production's resource, not staging's.
    const prodRef = `${SHOP}:${SHOP_PRD}`;
    expect(shop.map((r) => r.ref)).toEqual([prodRef, `${SHOP}:${SHOP_STG}`]);
    expect(
      partsOf(
        'railway__redeploy',
        { projectId: SHOP, serviceId: SERVICE, environmentId: SHOP_PRD },
        shop,
      ),
    ).toEqual([`${prodRef} ${ACTION.deploy}`]);
  });

  test('a deploy resolved from its environment alone names that environment too', () => {
    expect(partsOf('railway__accept-deploy', { environmentId: SHOP_STG }, shop)).toEqual([
      `${SHOP}:${SHOP_STG} ${ACTION.deploy}`,
    ]);
  });

  test('a read naming no environment is refused; list-services names each environment', () => {
    // The refusal names the argument to give, `environmentId`, and where its values are listed.
    for (const tool of ['railway__get-status', 'railway__list-deployments', 'railway__get-logs']) {
      expect(declined(tool, { projectId: SHOP }, shop), tool).toBe(
        'environmentId: required — name the environment the call reads, one of the project’s ' +
          'environments as railway__list-projects lists them ; its label decides the call.',
      );
    }
    // Each part names one environment's resource: each label decides its own.
    expect(partsOf('railway__list-services', { projectId: SHOP }, shop)).toEqual([
      `${SHOP}:${SHOP_PRD} ${ACTION.readRuntime}`,
      `${SHOP}:${SHOP_STG} ${ACTION.readRuntime}`,
    ]);
  });

  test('list-services refuses a project one of whose environments is not a Railway id', () => {
    const [odd] = environmentResources({
      id: SHOP,
      name: 'shop',
      environments: [
        { id: SHOP_PRD, name: 'production' },
        { id: 'not a railway id', name: 'staging' },
      ],
      services: [{ id: SERVICE, name: 'api' }],
    }) as [Resource];
    expect(declined('railway__list-services', { projectId: SHOP }, [odd])).toBe(
      'railway__list-services: an environment of the project is not a Railway id.',
    );
  });

  test('projectId is never deduced, even from the single Railway project ; other services are ignored', () => {
    expect(declined('railway__list-services', {}, [foreign, staging])).toBe(PROJECT_ID_MISSING);
    expect(
      partsOf('railway__list-services', { projectId: PROJECT_STG }, [foreign, staging]),
    ).toEqual([`${PROJECT_STG}:${ENV_STG} ${ACTION.readRuntime}`]);
  });

  test('accept-deploy finds its project through the discovered environments', () => {
    expect(partsOf('railway__accept-deploy', { environmentId: ENV_PRD }, [staging, prod])).toEqual([
      `${PROJECT_PRD}:${ENV_PRD} ${ACTION.deploy}`,
    ]);
  });

  test('accept-deploy with a single mission project still checks the environment belongs to it', () => {
    expect(partsOf('railway__accept-deploy', { environmentId: ENV_STG })).toEqual([
      `${PROJECT_STG}:${ENV_STG} ${ACTION.deploy}`,
    ]);
    // ENV_PRD is an environment of a project the mission does not select.
    expect(declined('railway__accept-deploy', { environmentId: ENV_PRD })).toBe(
      `'${ENV_PRD}' is not a known environment`,
    );
    expect(
      declined('railway__accept-deploy', { projectId: PROJECT_STG, environmentId: ENV_PRD }),
    ).toBe(`'${ENV_PRD}' is not a known environment`);
    expect(declined('railway__accept-deploy', {})).toBe(
      `environmentId: required, it is the only id the request carries to name the target. ${LIST_HINT_TEXT}`,
    );
    expect(declined('railway__accept-deploy', { environmentId: 42 })).toBe(
      'environmentId: malformed ref.',
    );
  });

  test('an explicit projectId does not exempt environmentId from the check', () => {
    const crossed = { projectId: PROJECT_STG, environmentId: ENV_PRD };
    const refusal = `'${ENV_PRD}' is not a known environment`;
    expect(declined('railway__redeploy', { ...crossed, serviceId: SERVICE })).toBe(refusal);
    expect(declined('railway__list-variables', crossed)).toBe(refusal);
    expect(declined('railway__railway-agent', { ...crossed, message: 'hi' })).toBe(refusal);
    // Both projects in the mission : the pair must still agree.
    expect(declined('railway__list-variables', crossed, [staging, prod])).toBe(refusal);
  });

  test('a project without discovered environments accepts no environmentId', () => {
    // An environment resource whose project carries no environment list: discovery never
    // stored them.
    const bare: Resource = {
      service: 'railway',
      ref: `${PROJECT_STG}:${ENV_STG}`,
      displayName: 'api',
      metadata: { project: { id: PROJECT_STG, name: 'api' } },
    };
    const named = { projectId: PROJECT_STG };
    // P852: no fact of discovery on the project, which may be outside the mission.
    expect(declined('railway__accept-deploy', { ...named, environmentId: ENV_STG }, [bare])).toBe(
      `'${ENV_STG}' is not a known environment`,
    );
    expect(declined('railway__list-variables', { ...named, environmentId: ENV_STG }, [bare])).toBe(
      `'${ENV_STG}' is not a known environment`,
    );
    // `list-services` reads every environment of the project: none known, refused too.
    expect(declined('railway__list-services', named, [bare])).toBe(
      `'${PROJECT_STG}' is not a known project`,
    );
  });

  test('a resource that names no project is not read: no Railway project is known', () => {
    const projectless: Resource = { ...staging, metadata: { environment: 'staging' } };
    expect(declined('railway__list-services', {}, [projectless])).toBe(PROJECT_ID_MISSING);
    expect(declined('railway__list-services', { projectId: PROJECT_STG }, [projectless])).toMatch(
      /is not a known project/,
    );
  });

  test('refuses an unknown project, a missing target, a mission without Railway project, naming none', () => {
    const hint = LIST_HINT_TEXT;
    expect(declined('railway__list-services', { projectId: PROJECT_PRD })).toBe(
      `'${PROJECT_PRD}' is not a known project`,
    );
    expect(declined('railway__list-services', {}, [staging, prod])).toBe(PROJECT_ID_MISSING);
    // accept-deploy: what to pass instead, an environment of one of the projects or the project.
    expect(
      declined('railway__accept-deploy', { environmentId: 'unknown-env' }, [staging, prod]),
    ).toBe("'unknown-env' is not a known environment");
    expect(declined('railway__accept-deploy', {}, [staging, prod])).toBe(
      `environmentId: required, it is the only id the request carries to name the target. ${hint}`,
    );
    expect(declined('railway__list-services', {}, [foreign])).toBe(PROJECT_ID_MISSING);
    expect(declined('railway__list-services', { projectId: 42 })).toBe(
      `projectId: malformed ref, and not the name of a known project. ${LIST_HINT_TEXT}`,
    );
  });

  test('refuses malformed identifiers instead of naming them in a part', () => {
    expect(
      declined('railway__get-logs', {
        projectId: PROJECT_STG,
        environmentId: ENV_STG,
        serviceId: 'a b',
      }),
    ).toBe('serviceId: malformed ref.');
    expect(
      declined('railway__upsert-variable', {
        projectId: PROJECT_STG,
        name: 'BAD,NAME',
        value: 'x',
      }),
    ).toBe('name: malformed variable name.');
    expect(
      declined('railway__upsert-variables', { projectId: PROJECT_STG, variables: { 'A]': '1' } }),
    ).toBe('variables: malformed variable name.');
  });

  test('account-level tools need no project and carry no environment; an unknown tool is refused', () => {
    expect(partsOf('railway__whoami', {}, [])).toEqual([
      `${ACCOUNT_RESOURCE.ref} ${ACTION.readAccount}`,
    ]);
    expect(partsOf('railway__create-project', { name: 'x' }, [])).toEqual([
      `${ACCOUNT_RESOURCE.ref} ${ACTION.createProject}`,
    ]);
    expect(declined('railway__nope', {}, [])).toBe("unknown railway tool 'railway__nope'.");
  });

  test('refusals come in the reader order: tool, arguments, target, variables, environments', () => {
    // An argument the tool does not declare is refused before the project is looked up.
    expect(declined('railway__list-services', { projectId: PROJECT_PRD, extra: 1 })).toBe(
      "extra: not an argument of 'railway__list-services' — nothing reads it, so it is not sent.",
    );
    // The target before the variable it writes.
    expect(
      declined('railway__upsert-variable', {
        projectId: PROJECT_PRD,
        name: 'BAD,NAME',
        value: 'x',
      }),
    ).toBe(`'${PROJECT_PRD}' is not a known project`);
    // The variable before the environments of a project discovery listed none of.
    const bare: Resource = {
      service: 'railway',
      ref: `${PROJECT_STG}:${ENV_STG}`,
      displayName: 'api',
      metadata: { project: { id: PROJECT_STG, name: 'api' } },
    };
    expect(
      declined(
        'railway__upsert-variable',
        { projectId: PROJECT_STG, name: 'BAD,NAME', value: 'x' },
        [bare],
      ),
    ).toBe('name: malformed variable name.');
    expect(
      declined('railway__upsert-variable', { projectId: PROJECT_STG, name: 'OK', value: 'x' }, [
        bare,
      ]),
    ).toBe(`'${PROJECT_STG}' is not a known project`);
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

  test('services not recorded stay unknown: the project as named is answered unknown (P852)', () => {
    // An environment discovered before services were recorded: no `services` key at all.
    const { services: _unrecorded, ...facts } = staging.metadata as Record<string, unknown>;
    const noServices: Resource = { ...staging, metadata: facts };
    const out = split(
      'railway__redeploy',
      { projectId: PROJECT_STG, environmentId: ENV_STG, serviceId: SERVICE },
      [noServices],
    );
    expect(out).toEqual({
      declined: `'${PROJECT_STG}' is not a known project`,
      unknown: { type: 'project', ref: PROJECT_STG },
    });
    expect(projectsOf([noServices])[0]?.metadata).not.toHaveProperty('services');
    // Recorded empty, the service is simply not one of them: the same answer, so whether the
    // discovery recorded services is not told.
    const none: Resource = { ...staging, metadata: { ...facts, services: [] } };
    const known = split(
      'railway__redeploy',
      { projectId: PROJECT_STG, environmentId: ENV_STG, serviceId: SERVICE },
      [none],
    );
    expect(known).toEqual(out);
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

  test('the plugin loads: the environment is granted under its project, its field the environment name', () => {
    expect(pluginIssues(railwayPlugin)).toEqual([]);
    const environment = railwayResourceTypes.find((t) => t.id === 'environment');
    expect(environment).toMatchObject({
      parent: 'project',
      refUnderParent: true,
      fields: [{ name: ENVIRONMENT_FIELD, word: 'environment' }],
    });
  });

  test("the default rules put an environment named production in 'protected'", () => {
    const environment = railwayResourceTypes.find((t) => t.id === 'environment');
    expect(environment?.defaultRules?.[0]).toEqual({
      label: 'protected',
      operator: 'and',
      when: [{ field: ENVIRONMENT_FIELD, glob: 'production' }],
    });
    // The field it tests is what each environment resource carries.
    const [prodEnv, stagingEnv] = environmentResources(facts);
    expect(prodEnv?.fields?.[ENVIRONMENT_FIELD]).toBe('production');
    expect(stagingEnv?.fields?.[ENVIRONMENT_FIELD]).toBe('staging');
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
      expect(split(tool, { projectId: PROJECT_STG }, [staging])).toEqual({
        declined: `projectId: not an argument of '${tool}' — nothing reads it, so it is not sent.`,
      });
      expect(
        await refusalText(railwayPlugin.execute(execCtx(never), tool, { projectId: PROJECT_STG })),
      ).toMatch(/^projectId: not an argument/);
    }
    expect(never.calls).toHaveLength(0);
  });

  test('projectId takes the exact name; the part and the request carry the id', async () => {
    expect(partsOf('railway__list-services', { projectId: 'api (prod)' }, [staging, prod])).toEqual(
      [`${PROJECT_PRD}:${ENV_PRD} ${ACTION.readRuntime}`],
    );
    const fetch = answering();
    await railwayPlugin.execute(execCtx(fetch, [staging, prod]), 'railway__list-services', {
      projectId: 'api (prod)',
    });
    expect(argsOf(fetch)).toEqual({ projectId: PROJECT_PRD });
    // The GraphQL tools too.
    expect(
      split('railway__list-variables', { projectId: 'api (prod)', environmentId: ENV_PRD }, [
        staging,
        prod,
      ]),
    ).toHaveProperty('parts');
  });

  test('a name is matched exactly, never loosely', () => {
    for (const projectId of ['API (PROD)', 'api', 'api (prod) ', 'prod']) {
      const out = declined('railway__list-services', { projectId }, [staging, prod]);
      // Refused, repeating only what the agent gave, and naming no project of the mission.
      expect(out, projectId).toMatch(/is not a known project|malformed ref/);
      expect(out, projectId).not.toMatch(/api \(staging\)/);
    }
  });

  test('a name two mission projects share is declined naming their ids (P923); the id still reaches either', async () => {
    const shared = `projectId: 'api (staging)' is the name of several projects of this mission (${PROJECT_STG}, ${PROJECT_OTHER}); name one with projectId by its ref.`;
    const out = split('railway__list-services', { projectId: 'api (staging)' }, [staging, twin]);
    expect(out).toEqual({ declined: shared });
    // The id still reaches either.
    expect(
      split('railway__list-services', { projectId: PROJECT_OTHER }, [staging, twin]),
    ).toHaveProperty('parts');
    const never = mockFetch([]);
    expect(
      await refusalText(
        railwayPlugin.execute(execCtx(never, [staging, twin]), 'railway__list-services', {
          projectId: 'api (staging)',
        }),
      ),
    ).toBe(shared);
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
    expect(split('railway__accept-deploy', crossed, [staging, prod])).toEqual({
      declined: `'${ENV_PRD}' is not a known environment`,
      unknown: { type: 'environment', ref: ENV_PRD },
    });
    expect(
      await refusalText(
        railwayPlugin.execute(execCtx(never, [staging, prod]), 'railway__accept-deploy', crossed),
      ),
    ).toMatch(/is not a known environment/);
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
    const text = declined('railway__list-services', {}, many);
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
    const found = await railwayPlugin.discoverResources(connCtx(fetch));
    // Five pages of projects, then the account's workspaces (none).
    expect(fetch.calls).toHaveLength(6);
    // Railway still has more: the list is cut, so the host marks nothing it did not see as gone.
    expect(found).toMatchObject({ truncated: true });
    // The root, then five times a project and its one environment.
    expect(discoveredList(found).resources).toHaveLength(11);
  });

  test("a workspace's projects cut at the paging cap cut the whole list", async () => {
    const WORKSPACE = 'ws-1';
    const fetch = mockFetch([
      {
        url: RAILWAY_GRAPHQL_URL,
        respond: (c) => {
          const query = (c.json as { query: string }).query;
          if (query.includes('vaubaanWorkspaces')) {
            return { data: { me: { workspaces: { edges: [{ node: { id: WORKSPACE } }] } } } };
          }
          if (query.includes('vaubaanWorkspaceProjects')) {
            return page([{ id: PROJECT_PRD, name: 'w', envs: [[ENV_PRD, 'production']] }], 'more');
          }
          return page([{ id: PROJECT_STG, name: 'p', envs: [[ENV_STG, 'staging']] }], null);
        },
      },
    ]);
    const found = await railwayPlugin.discoverResources(connCtx(fetch));
    expect(found).toMatchObject({ truncated: true });
    expect(discoveredList(found).resources.map((r) => r.ref)).toContain(PROJECT_PRD);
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
