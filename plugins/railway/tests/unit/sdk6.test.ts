/**
 * The `railway` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account is the root, its projects under it, each project's environments under it (risk
 * model §2.3); the use cases replayed on the demo data under the default limits. A wrong
 * split is a security hole (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import railwayDemo from '../../src/demo.ts';
import railwayPlugin, {
  ACCOUNT_REF,
  ACTION,
  environmentResources,
  partsOfRailway,
  PROJECT_TYPE,
  TOOL,
} from '../../src/index.ts';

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
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), railwayPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(railwayPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(railwayPlugin)).not.toThrow();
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
