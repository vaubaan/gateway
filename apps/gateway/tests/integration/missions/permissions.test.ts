import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { budgetMissionOf } from '../../../src/server/budget';
import { rightsOfLines, sortAccount } from '../../support/store/labels';
import type { MissionPolicyEntry } from '@vaubaan/shared';

const READ = 'depot.read';
const WRITE = 'depot[staging].write';

/** What a line of `risk` consumed: these missions have one set. */
function consumedOn(consumed: ReadonlyMap<string, number>, risk: string): number | undefined {
  return [...consumed].find(([line]) => line.endsWith(`::${risk}`))?.[1];
}

/**
 * A mission's rights are its labels' (ADR each-label-carries-its-rights-a-mission-picks-labels):
 * here the rig's label `mission-1` holds `app-staging`; an owner changing its rights is what
 * once was the creator's permission edit. A refused action raises a "grant this action"
 * request for the label (spec §3.3 bis; its edges: `tests/integration/requests/grant-action.test.ts`).
 */
describe('label rights changed under a mission', () => {
  let rig: ExecutionInstance;
  let mission: IssuedMission;
  beforeEach(async () => {
    rig = await executionInstance();
    mission = await rig.issue({ policy: [line(READ, 3)], spaces: ['app-staging'] });
  });
  afterEach(async () => {
    await rig.close();
  });
  /** An owner sets the rights of the mission's label (`app-staging`), as the rig named it. */
  function setRights(next: readonly MissionPolicyEntry[]) {
    sortAccount(rig.root.store, rig.account.id, {
      labels: { 'mission-1': { when: ['identifier app-staging'], rights: rightsOfLines(next) } },
    });
  }
  async function usage() {
    const stored = await rig.root.store.missions.getById(mission.mission.id);
    return rig.root.budget.usageOf(budgetMissionOf(stored!), new Date());
  }
  it('refuses, raising a request to grant the action to the label: the refusal carries its URL', async () => {
    const body = await rig.call(mission, 'depot__write_item', { space: 'app-staging' });
    expect(body.error?.data?.code).toBe('action-not-granted');
    expect(body.error?.data?.refusal_id).toBeUndefined();
    expect(body.error?.data).toMatchObject({
      request_id: expect.any(String) as unknown,
      request_url: expect.stringContaining('/r/') as unknown,
      label: 'mission-1',
    });
    expect(String(body.error?.data?.hint)).toContain(
      'A request to grant that action to the label was raised',
    );
    expect(body.error?.message).toMatch(/^Vaubaan refused the call: action-not-granted\. /);
    const [request] = await rig.root.store.requests.listForMission(mission.mission.id);
    expect(request).toMatchObject({ sort: 'grant-action', riskId: WRITE });
    expect(rig.depot.calls).toHaveLength(0);
  });
  it('a right the owner adds to the label serves the same key at once, and what was used stays used', async () => {
    await rig.call(mission, 'depot__read_item', { space: 'app-staging' });
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error?.data?.code,
    ).toBe('action-not-granted');
    setRights([line(READ, 3), line(WRITE, 2)]);
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error,
    ).toBeUndefined();
    const { consumed } = await usage();
    expect(consumedOn(consumed, READ)).toBe(1);
    expect(consumedOn(consumed, WRITE)).toBe(1);
  });
  it('keeps consumed quota across removal and re-addition of a right', async () => {
    await rig.call(mission, 'depot__read_item', { space: 'app-staging' });
    setRights([]);
    expect(
      (await rig.call(mission, 'depot__read_item', { space: 'app-staging' })).error,
    ).toBeDefined();
    setRights([line(READ, 3)]);
    expect(consumedOn((await usage()).consumed, READ)).toBe(1);
  });
  it('retires an unused one-call approval when its right is removed', async () => {
    const gated = [line(READ, 3), line(WRITE, 2, { gate: 'approval' })];
    setRights(gated);
    const refused = await rig.call(mission, 'depot__write_item', { space: 'app-staging' });
    expect(refused.error?.data?.code).toBe('approval-required');
    const id = String(refused.error?.data?.request_url).split('/').at(-1)!;
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: true });
    expect(await rig.root.store.approvals.listActive(mission.mission.id)).toHaveLength(1);
    setRights([line(READ, 3)]);
    setRights(gated);
    expect(await rig.root.store.approvals.listActive(mission.mission.id)).toHaveLength(0);
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error?.data?.code,
    ).toBe('approval-required');
    expect(rig.depot.calls).toHaveLength(0);
  });
  it('refuses a removed right even when a call carries the mission as loaded before', async () => {
    const old = budgetMissionOf(mission.mission);
    setRights([]);
    await expect(
      rig.root.budget.recordCall({
        mission: old,
        tool: 'depot__read_item',
        args: {},
        risks_touched: [READ],
        now: new Date(),
      }),
    ).rejects.toThrow('absent from the mission policy');
    expect(rig.depot.calls).toHaveLength(0);
  });
  it('reads a stricter gate after removal and re-addition before a stale call decides', async () => {
    const old = budgetMissionOf(mission.mission);
    setRights([]);
    setRights([line(READ, 3, { gate: 'approval' })]);
    expect(
      await rig.root.budget.recordCall({
        mission: old,
        tool: 'depot__read_item',
        args: { space: 'app-staging' },
        risks_touched: [READ],
        now: new Date(),
      }),
    ).toMatchObject({ outcome: 'refused', refusal: { code: 'approval-required' } });
  });
});
