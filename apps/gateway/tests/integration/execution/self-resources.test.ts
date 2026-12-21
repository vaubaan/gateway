/**
 * SEC 2026-10-15 H1 — the instance's own resources are never reachable by a
 * mission (handbook configuration, "Self resources"), on accounts sorted by labels
 * (ADR each-label-carries-its-rights-a-mission-picks-labels). The Depot fixture
 * stands in for Fly or Railway: `VAUBAAN_SELF_RESOURCES=depot:app-prod` plays the
 * part of `FLY_APP_NAME` / `RAILWAY_PROJECT_ID`.
 *
 *   sorting    a rule `name *` (what the labels migration writes for a pattern `*`)
 *              matches the instance's own resource, yet no label holds it;
 *   issuance   flagged in the issuance context, in no label's resources;
 *   execution  a mission picking that label, or a label whose rule names the resource
 *              itself, cannot reach it: the door refuses the call, nothing reaches the
 *              plugin; the other resources of the label still work;
 *   detail     the mission page and the kit do not list it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadMissionContext } from '../../../src/server/execution/mission-context';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const SELF = 'app-prod';

describe('self resources: never reachable by a mission', () => {
  let instance: ExecutionInstance;

  beforeEach(async () => {
    instance = await executionInstance({ env: { VAUBAAN_SELF_RESOURCES: `depot:${SELF}` } });
    // "host" names the instance's own space; "any" catches every other one, now and later.
    sortAccount(instance.root.store, instance.account.id, {
      labels: {
        host: { when: [`identifier ${SELF}`], rights: { 'depot.read': 'auto' } },
        any: { when: ['name *'], rights: { 'depot.read': 'auto' } },
      },
    });
  });
  afterEach(async () => {
    await instance.close();
  });

  async function picking(labels: string[]): Promise<IssuedMission> {
    const result = await instance.root.missions.service.issue(instance.ada, {
      name: `Picks ${labels.join(', ')}`,
      accounts: [{ account_id: instance.account.id, labels }],
    });
    if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
    return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
  }

  it('reads the configured self resource', () => {
    expect(instance.root.config.selfResources).toEqual([
      { service: 'depot', ref: SELF, source: 'config' },
    ]);
  });

  it('flags it at issuance and puts it in no label, though a rule matches it', async () => {
    const { root, ada, account } = instance;
    const context = await root.missions.service.issuanceContext(ada);
    const issuance = context.find((c) => c.id === account.id);
    expect(issuance?.resources.filter((r) => r.self).map((r) => r.ref)).toEqual([SELF]);
    const byName = new Map(issuance?.labels.map((l) => [l.name, l.resources.map((r) => r.ref)]));
    expect(byName.get('host')).toEqual([]);
    expect(byName.get('any')?.sort()).toEqual(['app-staging', 'scratch']);
  });

  it('refuses at execution a call on it from a mission picking "name *"', async () => {
    const mission = await picking(['any']);
    const seen = instance.depot.calls.length;

    const refused = await instance.call(mission, 'depot__read_item', { space: SELF });
    expect(refused.error).toBeDefined();
    // P852 B: the common refusal and its "reach this resource", whose page offers refuse only.
    expect(refused.error?.data).toMatchObject({ code: 'label-not-in-mission' });
    expect(JSON.stringify(refused.error)).not.toContain(SELF);
    expect(typeof refused.error?.data?.request_url).toBe('string');
    expect(instance.depot.calls.length).toBe(seen);

    // The other spaces of the same label still work.
    const allowed = await instance.call(mission, 'depot__read_item', { space: 'scratch' });
    expect(allowed.error).toBeUndefined();
    expect(instance.depot.calls.length).toBe(seen + 1);
  });

  it('refuses it too from a mission picking the label whose rule names it', async () => {
    const mission = await picking(['host', 'any']);
    const seen = instance.depot.calls.length;
    const refused = await instance.call(mission, 'depot__read_item', { space: SELF });
    expect(refused.error?.data).toMatchObject({ code: 'label-not-in-mission' });
    expect(JSON.stringify(refused.error)).not.toContain(SELF);
    expect(instance.depot.calls.length).toBe(seen);
  });

  it('marks the account that reaches it, so its unbound tools are unavailable (re-check M-1)', async () => {
    const { mission } = await picking(['host', 'any']);
    const { root } = instance;
    const token = {
      id: 't',
      prefix: 'p',
      holder: { kind: 'member' as const, userId: instance.ada.id },
    };
    const withSelf = await loadMissionContext(
      root.store,
      mission,
      token as never,
      root.config.selfResources,
      () => null,
    );
    expect(withSelf.accounts[0]?.hosts_instance).toBe(true);
    expect(withSelf.resources.map((r) => r.ref)).not.toContain(SELF);
    const without = await loadMissionContext(root.store, mission, token as never, [], () => null);
    expect(without.accounts[0]?.hosts_instance).toBe(false);
    expect(without.resources.map((r) => r.ref)).toContain(SELF);
  });

  it('is not listed on the mission page nor in the kit', async () => {
    const { mission } = await picking(['host', 'any']);
    const detail = await instance.root.missions.service.get(instance.ada, mission.id);
    expect(detail?.accounts[0]?.resources.map((r) => r.ref).sort()).toEqual([
      'app-staging',
      'scratch',
    ]);
    expect(detail?.kit?.agent_instructions ?? '').not.toContain(`\`${SELF}\``);
  });
});
