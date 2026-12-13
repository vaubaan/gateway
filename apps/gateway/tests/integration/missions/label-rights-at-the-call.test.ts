/**
 * A label's rights, changed by an owner of the account, apply to every mission picking it
 * from the next call (ADR each-label-carries-its-rights-a-mission-picks-labels; spec §3.2).
 * Over the real composition root: the store, the mission service and the budget the
 * execution door decides with. What the per-mission limit and gate edits proved before the
 * labels, proven of the label now:
 *
 *   - a quota or a rate moves up or down for the current period at once: what was used
 *     stays used, and a quota under it leaves the right exhausted until its period ends;
 *   - no call decided after the change passes above the new limit, even one whose mission
 *     was loaded before it (the race), nor any of the calls in flight while it drops;
 *   - a gate set to ask first asks at the next call; set back to auto, the call passes and
 *     the open request is left where it is;
 *   - the mission itself never moves: same accounts, same labels, same end.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { budgetMissionOf } from '../../../src/server/budget';
import type { MissionRecord } from '../../../src/server/store/types';
import { sortAccount, type RightSpec } from '../../support/store/labels';
import {
  DAY_SECONDS,
  issueMission,
  MERGE,
  openAuditRig,
  PR,
  READ,
  seedCall,
  type OperatorRig,
} from '../audit/support';

describe("a label's rights changed by an owner, at the next call", () => {
  let rig: OperatorRig;
  /** Picks `work`: READ quota 5, PR quota 2, MERGE quota 2 under approval; rate 50 a minute. */
  let mission: MissionRecord;

  beforeEach(async () => {
    rig = await openAuditRig();
    mission = await issueMission(rig);
  });
  afterEach(async () => {
    await rig.root.close();
  });

  const right = (quota: number, more: Partial<Exclude<RightSpec, string>> = {}) => ({
    quota,
    rateLimit: 50,
    rateWindowSeconds: 60,
    periodSeconds: DAY_SECONDS,
    ...more,
  });
  /** The owner writes `work` again with these rights (the rest as the rig gave them). */
  const setRights = (rights: Partial<Record<string, RightSpec>>) =>
    sortAccount(rig.root.store, rig.seeded.github.account.id, {
      labels: {
        work: {
          when: ['name *'],
          rights: {
            [READ]: right(5),
            [PR]: right(2),
            [MERGE]: right(2, { gate: 'approval' }),
            ...rights,
          } as Record<string, RightSpec>,
        },
      },
    });
  const fresh = async (id = mission.id): Promise<MissionRecord> => {
    const record = await rig.root.store.missions.getById(id);
    if (!record) throw new Error('the mission vanished');
    return record;
  };
  /** One call as the door records it, on the mission as `stored` holds it (stale or not). */
  const call = async (stored: MissionRecord, riskId = READ, n = 1) =>
    (await seedCall(rig, stored, { tool: 'github__tool', risks: [riskId], args: { n } })).result;

  it('reads the rights from the label: a change moves the lines, never the mission', async () => {
    const before = await fresh();
    setRights({ [READ]: right(9, { rateLimit: 4 }), [PR]: right(1) });
    const after = await fresh();
    const lineOf = (m: MissionRecord, riskId: string) => m.lines.find((l) => l.riskId === riskId);
    expect(lineOf(after, READ)).toMatchObject({ quota: 9, rateLimit: 4 });
    expect(lineOf(after, PR)).toMatchObject({ quota: 1, rateLimit: 50 });
    expect(lineOf(after, MERGE)).toEqual(lineOf(before, MERGE));
    expect(after.accounts).toEqual(before.accounts);
    expect(after.expiresAt).toBe(before.expiresAt);
    expect(after.periodAnchor).toBe(before.periodAnchor);
  });

  it('applies at once to the current period: what was used stays used, a lower quota exhausts the right until its period ends', async () => {
    for (let n = 1; n <= 3; n += 1)
      expect((await call(await fresh(), READ, n)).outcome).toBe('allowed');

    // Lowered under what was used: exhausted, the three calls stay counted.
    setRights({ [READ]: right(2) });
    expect(await call(await fresh(), READ, 4)).toMatchObject({
      outcome: 'refused',
      refusal: { code: 'budget-exhausted', risk_id: READ, quota: 2, consumed: 3 },
    });
    const detail = await rig.root.missions.service.get(rig.seeded.ada, mission.id);
    expect(detail?.state).toMatchObject({
      kind: 'active',
      exhausted: [expect.stringMatching(new RegExp(`::${READ.replace('.', '\\.')}$`))],
    });
    // The other rights of the label keep working.
    expect((await call(await fresh(), PR)).outcome).toBe('allowed');

    // Raised again: the calls used still count, the room is what is left above them.
    setRights({ [READ]: right(4) });
    expect(await call(await fresh(), READ, 5)).toMatchObject({
      outcome: 'allowed',
      remaining: { [READ]: 0 },
    });
    expect((await call(await fresh(), READ, 6)).outcome).toBe('refused');

    // The next period starts from zero under the new limit.
    const next = await seedCall(rig, await fresh(), {
      tool: 'github__tool',
      risks: [READ],
      args: { n: 7 },
      now: new Date(Date.now() + DAY_SECONDS * 1000),
    });
    expect(next.result).toMatchObject({ outcome: 'allowed', remaining: { [READ]: 3 } });
  });

  it('a call decided after the change uses the new limit, even when its mission was loaded before (the race)', async () => {
    const stale = await fresh();
    expect((await call(stale, READ, 1)).outcome).toBe('allowed');
    setRights({ [READ]: right(1) });
    // `stale` still says quota 5: the decision reads the label's right in its transaction.
    expect(await call(stale, READ, 2)).toMatchObject({
      outcome: 'refused',
      refusal: { code: 'budget-exhausted', quota: 1, consumed: 1 },
    });
  });

  it('calls in flight while the limit drops: none passes above the new limit', async () => {
    const stale = budgetMissionOf(await fresh());
    // Ten calls start on the mission as loaded (quota 5), and the owner drops the quota to 2
    // before any of them reaches its decision: each one yields once before its transaction.
    const inFlight = Array.from({ length: 10 }, (_, n) =>
      rig.root.budget.recordCall({
        mission: stale,
        tool: 'github__tool',
        args: { n },
        risks_touched: [READ],
        now: new Date(),
      }),
    );
    setRights({ [READ]: right(2) });
    const results = await Promise.all(inFlight);
    expect(results.filter((r) => r.outcome === 'allowed')).toHaveLength(2);
    expect(results.filter((r) => r.outcome === 'refused')).toHaveLength(8);

    // The rate the same: lowered to one call a minute while the quota stays.
    setRights({ [READ]: right(2), [PR]: right(2, { rateLimit: 1 }) });
    const rated = await Promise.all(
      [1, 2].map((n) =>
        rig.root.budget.recordCall({
          mission: stale,
          tool: 'github__tool',
          args: { n },
          risks_touched: [PR],
          now: new Date(),
        }),
      ),
    );
    expect(rated.map((r) => r.outcome).sort()).toEqual(['allowed', 'refused']);
    expect(rated.find((r) => r.outcome === 'refused')).toMatchObject({
      refusal: { code: 'rate-limited', limit: { max: 1, window_seconds: 60 } },
    });
  });

  it('auto → approval: the next call on the right asks; the other rights keep their gate', async () => {
    expect((await call(await fresh(), READ)).outcome).toBe('allowed');
    setRights({ [READ]: right(5, { gate: 'approval' }) });
    expect(await call(await fresh(), READ, 2)).toMatchObject({
      outcome: 'refused',
      refusal: { code: 'approval-required', risk_id: READ },
    });
    expect((await call(await fresh(), PR)).outcome).toBe('allowed');
  });

  it('approval → auto: calls pass without asking; the open request is left where it is', async () => {
    const asked = await call(await fresh(), MERGE);
    if (asked.outcome !== 'refused' || !asked.request_id) throw new Error('expected a request');
    setRights({ [MERGE]: right(2) });
    expect(await call(await fresh(), MERGE, 2)).toMatchObject({
      outcome: 'allowed',
      approval_ids: [],
    });
    // The request is still open: the creator answers it, or it expires.
    expect((await rig.root.store.requests.getById(asked.request_id))?.state).toBe('open');
  });
});
