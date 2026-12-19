/**
 * The plugin's rate ceiling (risk model §4bis, §8; intent "Keep a plugin's ceiling outside the
 * five refusals"): a speed the plugin declares for its service's API, applied per account and
 * per action whatever the mission, judged right after the call is split into parts and before
 * the five refusals. Over it, the call is `rate-limited` with `retry_after_seconds`: it raises
 * no request and counts nothing against any label's limit. Only a call that reaches the
 * service is recorded against it.
 *
 * The Depot rig with a ceiling of two reads a minute per account: `staging` (app-staging)
 * grants reads; no rule sorts `scratch`, in Unsorted. The mission picks `staging`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { IssuedMission, RpcBody } from '../../support/execution/testing';
import { requestRig, type RequestRig } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const CEILING = 2;
const READ = 'depot.read';
const ON_STAGING = { space: 'app-staging' };
const ON_SCRATCH = { space: 'scratch' };

describe("a plugin's rate ceiling, outside the five refusals", () => {
  let r: RequestRig;
  let mission: IssuedMission;

  const label = (quota: number) =>
    sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: { [READ]: { gate: 'auto', quota } } },
      },
    });

  beforeEach(async () => {
    r = await requestRig({ ceilings: { [READ]: CEILING } });
  });
  afterEach(async () => {
    await r.rig.close();
  });

  const read = (args: Record<string, unknown>, by: IssuedMission = mission) =>
    r.rig.call(by, 'depot__read_item', args);
  const fill = async (by: IssuedMission = mission) => {
    for (let n = 0; n < CEILING; n += 1) expect((await read(ON_STAGING, by)).error).toBeUndefined();
  };
  const counted = async (by: IssuedMission = mission) => {
    const log = await r.rig.root.store.missionLogs.getByMission(by.mission.id);
    if (!log) return 0;
    return (await r.rig.root.store.missionLogs.counters(log.id))
      .filter((c) => c.riskId === READ)
      .reduce((sum, c) => sum + c.consumed, 0);
  };
  const requests = async (by: IssuedMission = mission) =>
    r.rig.root.store.requests.listForMission(by.mission.id);
  const expectRateLimited = (body: RpcBody) => {
    expect(body.error?.data).toMatchObject({
      code: 'rate-limited',
      risk_id: READ,
      limit: { max: CEILING, window_seconds: 60 },
    });
    const wait = Number(body.error?.data?.retry_after_seconds);
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60);
    expect(body.error?.data?.request_url).toBeUndefined();
    expect(body.error?.data?.doc_url).toBeUndefined();
  };

  it('over the ceiling on a resource in Unsorted: rate-limited, no request', async () => {
    label(100);
    mission = await r.issued(['staging']);
    await fill();
    const body = await read(ON_SCRATCH);
    expectRateLimited(body);
    expect(await requests()).toEqual([]);
  });

  it('over the ceiling with the limit reached: rate-limited, the counter unchanged, no request', async () => {
    label(CEILING);
    mission = await r.issued(['staging']);
    await fill();
    expect(await counted()).toBe(CEILING);
    const body = await read(ON_STAGING);
    expectRateLimited(body);
    expect(await counted()).toBe(CEILING);
    expect(await requests()).toEqual([]);
    expect(r.rig.depot.calls).toHaveLength(CEILING);
  });

  it('two missions on the same account share the ceiling', async () => {
    label(100);
    mission = await r.issued(['staging']);
    const other = await r.issued(['staging'], r.rig.ada, 'Another reader');
    await fill();
    expectRateLimited(await read(ON_STAGING, other));
    expect(await counted(other)).toBe(0);
    expect(await requests(other)).toEqual([]);
  });

  it('under the ceiling the five apply, and a refused call is not counted against it', async () => {
    label(100);
    mission = await r.issued(['staging']);
    for (let n = 0; n < CEILING + 1; n += 1) {
      const body = await read(ON_SCRATCH);
      expect(body.error?.data?.code).toBe('resource-unsorted');
      expect(typeof body.error?.data?.request_id).toBe('string');
    }
    // Nothing reached the service: the two reads the ceiling allows still pass.
    await fill();
    expectRateLimited(await read(ON_STAGING));
  });
});
