/**
 * Railway's environments are its resources (Lot 7 step 6): the real Railway plugin's
 * classifier against the engine's placement (`candidateHoldings`) and the instance's own
 * resources (`isSelfResource`). A call naming an environment is decided on that environment's
 * label. A project read whose upstream takes no environment (`list-services`) fans out to every
 * environment of the project, each label deciding; one Railway takes an environment for is
 * refused without it (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root); a call naming
 * no project is decided on root. The instance's own project covers each of its environments.
 */
import { describe, expect, it } from 'vitest';

import { candidateHoldings } from '@vaubaan/gateway-core';
import type { Resource, Slice } from '@vaubaan/plugin-sdk';
import railwayPlugin, { environmentResources } from '@vaubaan/plugin-railway';

import { isSelfResource } from '../../../src/server/config';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const PROD = '00000000-0000-4000-8000-0000000000e1';
const STAGING = '00000000-0000-4000-8000-0000000000e2';
const SERVICE = '00000000-0000-4000-8000-00000000000a';

const [prod, staging] = environmentResources({
  id: PROJECT,
  name: 'api',
  environments: [
    { id: PROD, name: 'production' },
    { id: STAGING, name: 'staging' },
  ],
  services: [{ id: SERVICE, name: 'web' }],
}) as [Resource, Resource];

/** The labels as the engine holds them: prod, dev, and the built-in root. */
const HOLDINGS = [
  { id: 'prod', refs: [prod.ref], path_label: null },
  { id: 'dev', refs: [staging.ref], path_label: null },
  { id: '*root', refs: [], path_label: null, root: true },
];

function placed(tool: string, args: Record<string, unknown>): string[] | string {
  const out = railwayPlugin.classify(tool, args, [prod, staging]);
  if ('denied' in out) throw new Error(out.denied);
  const placement = candidateHoldings(
    out.slices as Slice[],
    HOLDINGS,
    undefined,
    railwayPlugin.paths,
    true,
  );
  return placement.kind === 'placed' ? placement.holdings.map((h) => h.id) : placement.kind;
}

describe('Railway environments as resources', () => {
  it("a call naming an environment is decided on that environment's label", () => {
    const deploy = { projectId: PROJECT, serviceId: SERVICE };
    expect(placed('railway__redeploy', { ...deploy, environmentId: PROD })).toEqual(['prod']);
    expect(placed('railway__redeploy', { ...deploy, environmentId: STAGING })).toEqual(['dev']);
  });

  it('edge 1: a call naming a project but no environment is decided on every environment, or refused', () => {
    // Railway lists a project's services for no environment: each environment's label decides.
    expect(placed('railway__list-services', { projectId: PROJECT })).toEqual(['prod', 'dev']);
    // Railway takes an environment for the deployments: the gateway requires it.
    expect(() => placed('railway__list-deployments', { projectId: PROJECT })).toThrow(
      /environmentId: required/,
    );
    // Creating a project names no project of the account: root decides it.
    expect(placed('railway__create-project', { name: 'new' })).toEqual(['*root']);
  });

  it("edge 2: the instance's own project covers each of its environments", () => {
    const self = [{ service: 'railway', ref: PROJECT }];
    expect(isSelfResource(self, 'railway', prod.ref)).toBe(true);
    expect(isSelfResource(self, 'railway', staging.ref)).toBe(true);
    expect(
      isSelfResource(self, 'railway', `${'0'.repeat(8)}-0000-4000-8000-000000000009:${PROD}`),
    ).toBe(false);
  });
});
