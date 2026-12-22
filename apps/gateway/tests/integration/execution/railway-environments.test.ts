/**
 * Railway's environments are its resources (Lot 7 step 6): the real Railway plugin's
 * split (`parts`) judged by the engine in the labels (`evaluatePartsForHoldings`; the 5.x
 * placement of slices left at step 17a) and the instance's own
 * resources (`isSelfResource`). A call naming an environment is decided on that environment's
 * label. A project read whose upstream takes no environment (`list-services`) fans out to every
 * environment of the project, each label deciding; one Railway takes an environment for is
 * refused without it (SDK 5.0, ADR a-plugin-declares-its-resource-tree-from-root); a call naming
 * no project is decided on root. The instance's own project covers each of its environments.
 */
import { describe, expect, it } from 'vitest';

import { evaluatePartsForHoldings, splitCall, splitsIntoParts } from '@vaubaan/gateway-core';
import type { Resource } from '@vaubaan/plugin-sdk';
import railwayPlugin, { environmentResources } from '@vaubaan/plugin-railway';

import { isSelfResource } from '../../../src/server/config';
import { withRoot } from '../../../src/server/execution';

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

/** Every action of the plugin: the labels below accept all, so only placement decides. */
const ALL = (railwayPlugin.actions ?? []).map((action) => action.id);

/** The labels as the engine holds them: prod, dev, and the built-in root. */
const HOLDINGS = [
  { id: 'prod', position: 1, refs: [prod.ref], accepted_risks: ALL },
  { id: 'dev', position: 2, refs: [staging.ref], accepted_risks: ALL },
  { id: '*root', position: 3, refs: [], root: true, accepted_risks: ALL },
];

/** The labels a call is judged in, in their order; the plugin's refusal thrown. */
function placed(tool: string, args: Record<string, unknown>): string[] {
  if (!splitsIntoParts(railwayPlugin)) throw new Error('railway splits its calls into parts');
  const account = { id: 'acc', service: 'railway', display_name: 'Railway' };
  const outcome = splitCall(
    railwayPlugin,
    tool,
    args,
    withRoot([prod, staging], railwayPlugin, account),
  );
  if ('declined' in outcome) throw new Error(outcome.declined);
  const verdict = evaluatePartsForHoldings({
    outcome,
    holdings: HOLDINGS,
    resourceTypes: railwayPlugin.resourceTypes,
    // A creation the labels do not reach is warned first (creation-outside-mission); confirmed,
    // it is decided as any call, the flag granting nothing: what is asked here is where.
    confirmCreate: true,
  });
  if (verdict.kind !== 'allow') throw new Error(`not allowed: ${verdict.kind}`);
  const judged = Object.keys(verdict.holding_risks ?? {});
  return HOLDINGS.map((h) => h.id).filter((id) => judged.includes(id));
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
