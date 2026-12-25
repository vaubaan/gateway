/**
 * The `railway` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account is the root, its projects under it, each project's environments under it (risk
 * model §2.3); the use cases replayed on the demo data under the default limits. A wrong
 * split is a security hole (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
  refusalText,
  type MockFetch,
} from '@vaubaan/plugin-sdk/testing';

import railwayDemo from '../../src/demo.ts';
import railwayPlugin, {
  ACCOUNT_REF,
  ACTION,
  environmentResources,
  partsOfRailway,
  PROJECT_TYPE,
  RAILWAY_GRAPHQL_URL,
  RAILWAY_MCP_URL,
  TOOL,
} from '../../src/index.ts';
import { ENVIRONMENT_NAMED_REQUIRED } from '../../src/call.ts';

const resources = demoResources(railwayPlugin, railwayDemo);
const PROJECT = 'nw-api';
const staging = { projectId: PROJECT, environmentId: 'nw-env-staging' };
const parts = (tool: string, args: Record<string, unknown>) =>
  partsOfRailway(tool, args, resources);
const env = (name: string, action: string) => ({
  type: 'environment',
  resource: `${PROJECT}:nw-env-${name}`,
  action,
});
const root = (action: string) => ({ type: 'account', resource: 'account', action });

describe('railway in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(railwayPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(railwayPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(railwayPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(railwayPlugin, railwayDemo);
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(railwayPlugin, railwayDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times its row's headroom, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lands a project call in the environment it names, a read of the logs with the runtime read', () => {
    expect(parts(TOOL.redeploy, { ...staging, serviceId: 'nw-svc-api' })).toEqual({
      parts: [env('staging', ACTION.deploy)],
    });
    expect(parts(TOOL.getLogs, { ...staging, serviceId: 'nw-svc-api' })).toEqual({
      parts: [env('staging', ACTION.readLogs), env('staging', ACTION.readRuntime)],
    });
  });

  it('reads the services of every environment: the upstream takes none', () => {
    expect(parts(TOOL.listServices, { projectId: PROJECT })).toEqual({
      parts: [env('production', ACTION.readRuntime), env('staging', ACTION.readRuntime)],
    });
  });

  it('adds the replacement of every variable only when the write replaces them', () => {
    const variables = { ...staging, serviceId: 'nw-svc-api', variables: { A: '1' } };
    expect(parts(TOOL.upsertVariables, variables)).toEqual({
      parts: [env('staging', ACTION.upsertVariable)],
    });
    expect(parts(TOOL.upsertVariables, { ...variables, replace: true })).toEqual({
      parts: [env('staging', ACTION.upsertVariable), env('staging', ACTION.bulkVariablesReplace)],
    });
  });

  it("carries the agent's session on the root and what it may do in the environment", () => {
    expect(parts(TOOL.railwayAgent, { ...staging, message: 'scale' })).toEqual({
      parts: [
        root(ACTION.agentAction),
        env('staging', ACTION.deploy),
        env('staging', ACTION.upsertVariable),
        env('staging', ACTION.bulkVariablesReplace),
      ],
    });
  });

  it('puts the account tools on the root, a creation naming its project, and declines without it', () => {
    expect(parts(TOOL.createProject, { name: 'tiles' })).toEqual({
      parts: [root(ACTION.createProject)],
      creates: { type: 'project', parent: 'account', name: 'tiles' },
    });
    const withoutRoot = resources.filter((r) => r.type !== 'account');
    expect(partsOfRailway(TOOL.whoami, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('declines a service the project does not list as the project, as named, unknown (P852)', () => {
    expect(parts(TOOL.redeploy, { ...staging, serviceId: 'svc-elsewhere' })).toEqual({
      declined: `'${PROJECT}' is not a known project`,
      unknown: { type: 'project', ref: PROJECT },
    });
  });

  it('declines an environment not under the project given as unknown, whichever project holds it; a matching pair splits', () => {
    // parts() reads every project of the account, the mission's or not (P852, option B).
    const billing = [
      {
        service: 'railway',
        ref: 'nw-billing',
        type: PROJECT_TYPE,
        parent: ACCOUNT_REF,
        displayName: 'billing',
      },
      ...environmentResources({
        id: 'nw-billing',
        name: 'billing',
        environments: [{ id: 'nw-env-billing', name: 'production' }],
        services: [],
      }),
    ];
    const crossed = { projectId: PROJECT, environmentId: 'nw-env-billing' };
    const unknown = {
      declined: "'nw-env-billing' is not a known environment",
      unknown: { type: 'environment', ref: 'nw-env-billing' },
    };
    // Held by another project of the account, or by none: the same outcome.
    expect(partsOfRailway(TOOL.listVariables, crossed, [...resources, ...billing])).toEqual(
      unknown,
    );
    expect(partsOfRailway(TOOL.listVariables, crossed, resources)).toEqual(unknown);
    // A project whose discovery listed no environment: the same outcome, no fact of it told.
    const bare = billing.map((r) => ({ ...r, metadata: { ...r.metadata, environments: [] } }));
    expect(partsOfRailway(TOOL.listVariables, crossed, [...resources, ...bare])).toEqual(unknown);
    // An environment id two projects of the account list, named alone: the same unknown.
    const twin = environmentResources({
      id: 'nw-billing-2',
      name: 'billing-2',
      environments: [{ id: 'nw-env-billing', name: 'production' }],
      services: [],
    });
    expect(
      partsOfRailway(TOOL.listVariables, { environmentId: 'nw-env-billing' }, [
        ...resources,
        ...billing,
        ...twin,
      ]),
    ).toEqual(unknown);
    // The pair that matches splits into the environment's part.
    const matching = partsOfRailway(
      TOOL.listVariables,
      { projectId: 'nw-billing', environmentId: 'nw-env-billing' },
      [...resources, ...billing],
    );
    expect('parts' in matching && matching.parts.map((p) => p.resource)).toContain(
      'nw-billing:nw-env-billing',
    );
  });
});

describe('railway in SDK 6: what the shared resolveTarget refuses, in parts and in execute', () => {
  const executeOn = (fetch: MockFetch, on: readonly Resource[] = resources) =>
    executeContextOf(railwayPlugin, {
      credential: { kind: 'api-key', fields: { api_token: 'rlwy_at' }, metadata: {} },
      fetch,
      resources: on,
    });
  /** Railway's MCP server answering every call, as mcp.railway.com frames it. */
  const answering = () =>
    mockFetch([
      {
        url: RAILWAY_MCP_URL,
        respond: (c) => {
          const id = (c.json as { id: number }).id;
          const result = { content: [{ type: 'text', text: 'ok' }] };
          return `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`;
        },
      },
    ]);
  const sentArguments = (fetch: MockFetch) =>
    (fetch.calls[0]!.json as { params: { arguments: unknown } }).params.arguments;
  /** parts declines the call; execute refuses it with the same reason, before any request. */
  const declinedBoth = async (
    tool: string,
    args: Record<string, unknown>,
    on: readonly Resource[] = resources,
  ) => {
    const outcome = partsOfRailway(tool, args, on);
    if (!('declined' in outcome)) throw new Error(`${tool}: expected a decline`);
    const fetch = mockFetch([]);
    expect(await refusalText(railwayPlugin.execute(executeOn(fetch, on), tool, args)), tool).toBe(
      outcome.declined,
    );
    expect(fetch.calls, tool).toHaveLength(0);
    return outcome;
  };
  const project = (id: string, name: string) =>
    environmentResources({
      id,
      name,
      environments: [{ id: `${id}-env`, name: 'production' }],
      services: [],
    });

  it('declines a read of deployments, status or logs that names no environment', async () => {
    for (const tool of [TOOL.listDeployments, TOOL.getStatus, TOOL.getLogs]) {
      expect((await declinedBoth(tool, { projectId: PROJECT })).declined, tool).toBe(
        ENVIRONMENT_NAMED_REQUIRED,
      );
      expect(parts(tool, staging), tool).toHaveProperty('parts');
    }
  });

  it('replaces every variable when replace is anything but false, or the payload holds no key, and sends replace as given', async () => {
    const write = { ...staging, variables: { A: '1' } };
    const replaces = (args: Record<string, unknown>) => {
      const outcome = parts(TOOL.upsertVariables, args);
      if (!('parts' in outcome)) throw new Error('expected parts');
      return outcome.parts.some((p) => p.action === ACTION.bulkVariablesReplace);
    };
    expect(replaces(write)).toBe(false);
    expect(replaces({ ...write, replace: false })).toBe(false);
    for (const replace of [true, 'true', 'false', 1, 0, null]) {
      expect(replaces({ ...write, replace }), String(replace)).toBe(true);
    }
    for (const variables of [{}, 'A=1', ['A']]) {
      expect(replaces({ ...staging, variables, replace: false }), JSON.stringify(variables)).toBe(
        true,
      );
    }
    expect(replaces(staging)).toBe(true);
    for (const replace of ['true', null]) {
      const fetch = mockFetch([
        {
          method: 'POST',
          url: RAILWAY_GRAPHQL_URL,
          body: { data: { variableCollectionUpsert: true } },
        },
      ]);
      await railwayPlugin.execute(executeOn(fetch), TOOL.upsertVariables, { ...write, replace });
      const input = (fetch.calls[0]!.json as { variables: { input: Record<string, unknown> } })
        .variables.input;
      expect(input, String(replace)).toEqual({
        projectId: PROJECT,
        environmentId: 'nw-env-staging',
        variables: { A: '1' },
        replace,
      });
    }
  });

  it("gives Railway's agent naming no environment every environment of the project, and sends none", async () => {
    expect(parts(TOOL.railwayAgent, { projectId: PROJECT, message: 'scale' })).toEqual({
      parts: [
        root(ACTION.agentAction),
        env('production', ACTION.deploy),
        env('production', ACTION.upsertVariable),
        env('production', ACTION.bulkVariablesReplace),
        env('staging', ACTION.deploy),
        env('staging', ACTION.upsertVariable),
        env('staging', ACTION.bulkVariablesReplace),
      ],
    });
    const fetch = answering();
    await railwayPlugin.execute(executeOn(fetch), TOOL.railwayAgent, {
      projectId: PROJECT,
      message: 'scale',
    });
    expect(sentArguments(fetch)).toEqual({ projectId: PROJECT, message: 'scale' });
  });

  it('maps a project name to its id, exactly: the part and the request carry the id', async () => {
    expect(parts(TOOL.listServices, { projectId: 'weather-api' })).toEqual(
      parts(TOOL.listServices, { projectId: PROJECT }),
    );
    const fetch = answering();
    await railwayPlugin.execute(executeOn(fetch), TOOL.listServices, { projectId: 'weather-api' });
    expect(sentArguments(fetch)).toEqual({ projectId: PROJECT });
    for (const loose of ['Weather-API', 'weather-api ', 'weather', ' weather-api']) {
      // Declined, repeating only what the agent gave: an unknown name, or not even a ref.
      expect((await declinedBoth(TOOL.listServices, { projectId: loose })).declined, loose).toMatch(
        /is not a known project|malformed ref, and not the name of a known project/,
      );
    }
  });

  // P923 (threat model A51): a name resolves among the projects the mission reaches alone.
  const reaching = (on: readonly Resource[]) => ({ fields: {}, reached: on.map((r) => r.ref) });
  const servicesOf = (outcome: PartsOutcome) =>
    'parts' in outcome ? outcome.parts.map((p) => p.resource) : outcome;

  it("splits a name the mission's project bears on it, whatever the account holds outside under that name", () => {
    const mission = [...project('nw-shop-1', 'shop'), ...project('nw-billing', 'billing')];
    const outside = [...project('nw-shop-2', 'shop'), ...project('nw-shop-3', 'shop')];
    for (const count of [0, 2, 4]) {
      const account = [...mission, ...outside.slice(0, count)];
      expect(
        servicesOf(
          partsOfRailway(TOOL.listServices, { projectId: 'shop' }, account, reaching(mission)),
        ),
        `${count / 2} outside`,
      ).toEqual(['nw-shop-1:nw-shop-1-env']);
    }
  });

  // Y (2026-12-25): the one project outside bearing the name is split onto, which the gateway
  // refuses as a value no project bears; none or several outside: that decline itself.
  it('declines a name no mission project bears as a value no project bears, or splits onto the one project outside that bears it', () => {
    const mission = project('nw-billing', 'billing');
    for (const name of ['shop', 'my shop']) {
      const call = (on: readonly Resource[]) =>
        partsOfRailway(TOOL.listServices, { projectId: name }, on, reaching(mission));
      const unknown = {
        declined: `'${name}' is not a known project`,
        unknown: { type: 'project', ref: name },
      };
      expect(call(mission), name).toEqual(unknown);
      expect(
        call([...mission, ...project('nw-shop-1', name), ...project('nw-shop-2', name)]),
        name,
      ).toEqual(unknown);
      expect(servicesOf(call([...mission, ...project('nw-shop-1', name)])), name).toEqual([
        'nw-shop-1:nw-shop-1-env',
      ]);
    }
  });

  it('declines a name two mission projects share naming their ids alone, in parts and in execute; each splits by its id', async () => {
    const mission = [
      ...project('nw-shop-1', 'shop'),
      ...project('nw-shop-2', 'shop'),
      ...project('nw-billing', 'billing'),
    ];
    const account = [...mission, ...project('nw-shop-3', 'shop')];
    const text =
      "projectId: 'shop' is the name of several projects of this mission (nw-shop-1, nw-shop-2); name one with projectId by its ref.";
    expect(
      partsOfRailway(TOOL.listServices, { projectId: 'shop' }, account, reaching(mission)),
    ).toEqual({ declined: text });
    expect((await declinedBoth(TOOL.listServices, { projectId: 'shop' }, mission)).declined).toBe(
      text,
    );
    expect(
      servicesOf(partsOfRailway(TOOL.listServices, { projectId: 'nw-shop-2' }, mission)),
    ).toEqual(['nw-shop-2:nw-shop-2-env']);
    for (const [projectId, id] of [
      ['billing', 'nw-billing'],
      ['nw-shop-2', 'nw-shop-2'],
    ] as const) {
      const fetch = answering();
      await railwayPlugin.execute(executeOn(fetch, mission), TOOL.listServices, { projectId });
      expect(sentArguments(fetch), projectId).toEqual({ projectId: id });
    }
  });
});

// SDK `unknownResource`: `value` is the agent's value as given. A project named by its name
// splits as named by its id, and a decline cites the name, never the id it resolved to (the
// defect Supabase's branch tools had, Lot 7, 2026-12-23): over every sample naming a project,
// with each project of the account in its place.
describe('railway in SDK 6: a project named by its name', () => {
  /** The outcome by id, as the same call by name reads: the name wherever the id was cited. */
  const citingName = (outcome: PartsOutcome, ref: string, name: string): PartsOutcome =>
    !('declined' in outcome)
      ? outcome
      : {
          declined: outcome.declined.split(`'${ref}'`).join(`'${name}'`),
          ...(outcome.unknown === undefined
            ? {}
            : {
                unknown:
                  outcome.unknown.ref === ref ? { ...outcome.unknown, ref: name } : outcome.unknown,
              }),
        };

  it('splits and declines as by its id, a decline citing the name given, never the id', () => {
    let calls = 0;
    for (const [tool, samples] of Object.entries(railwayPlugin.examples ?? {})) {
      for (const sample of samples) {
        const on = sample.resources ?? [];
        const named = on.filter((r) => r.type === 'project' && r.displayName !== r.ref);
        if (!named.some((r) => r.ref === sample.args.projectId)) continue;
        for (const { ref, displayName: name } of named) {
          const byRef = partsOfRailway(tool, { ...sample.args, projectId: ref }, on);
          const byName = partsOfRailway(tool, { ...sample.args, projectId: name }, on);
          expect(byName, `${tool} by '${name}'`).toEqual(citingName(byRef, ref, name));
          calls += 1;
        }
      }
    }
    expect(calls).toBeGreaterThan(0);
  });

  it('declines a service the project named by its name does not list citing the name', () => {
    const name = resources.find((r) => r.ref === PROJECT)!.displayName;
    const foreign = {
      ...staging,
      projectId: name,
      serviceId: '00000000-0000-4000-8000-0000000000bb',
    };
    expect(parts(TOOL.redeploy, foreign)).toEqual({
      declined: `'${name}' is not a known project`,
      unknown: { type: 'project', ref: name },
    });
  });
});
