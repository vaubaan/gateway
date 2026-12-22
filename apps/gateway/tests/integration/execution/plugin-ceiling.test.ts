/**
 * The plugin's rate ceiling (risk model §4bis, §8; intent "Keep a plugin's ceiling outside the
 * five refusals"): a speed the plugin declares for its service's API, applied per account and
 * per action whatever the mission, judged right after the call is split into parts and before
 * the refusals. Over it, the call is `rate-limited` with `retry_after_seconds`: it raises
 * no request and counts nothing against any label's limit. Only a call that reaches the
 * service is recorded against it.
 *
 * A call on a resource the mission does not reach is never judged against it (P852, option B):
 * the ceiling is per account, and judging it would tell the agent which account holds the
 * resource, or that it exists. With the window full, such a call is refused
 * `label-not-in-mission` alike wherever the resource is, and it consumes nothing of the window.
 *
 * The Depot rig with a ceiling of two reads a minute per account: `staging` (app-staging)
 * grants reads, `prod` (app-prod) is a label the mission does not hold; no rule sorts `scratch`,
 * in Unsorted; "Depot far", of Ada alone and not in the mission, holds `far`; nothing holds
 * `nowhere`. The mission picks `staging`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { IssuedMission, RpcBody } from '../../support/execution/testing';
import { refusalShape, requestRig, type RequestRig } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const CEILING = 2;
const READ = 'depot.read';
const ON_STAGING = { space: 'app-staging' };
const ON_SCRATCH = { space: 'scratch' };
/**
 * The places on the mission's account of a resource it does not reach: one refusal for all
 * (P852). On an account the mission does not hold and listed by no account are the other two
 * (`ELSEWHERE`, also in `reach-resource-github.test.ts`).
 */
const NOT_REACHED = {
  'in a label the mission does not hold': { space: 'app-prod' },
  'in Unsorted': ON_SCRATCH,
};

/** The places off the mission's account: on "Depot far", and listed by no account. */
const ELSEWHERE = {
  'on an account the mission does not hold': { space: 'far' },
  'listed by no account': { space: 'nowhere' },
};

describe("a plugin's rate ceiling, outside the five refusals", () => {
  let r: RequestRig;
  let mission: IssuedMission;

  const label = (quota: number) =>
    sortAccount(r.rig.root.store, r.rig.account.id, {
      labels: {
        staging: { when: ['identifier app-staging'], rights: { [READ]: { gate: 'auto', quota } } },
        prod: { when: ['identifier app-prod'], rights: { [READ]: 'auto' } },
      },
    });
  /** "Depot far", Ada's, labelling `far`. */
  const farAccount = async () => {
    const far = await r.account({ name: 'Depot far', users: [r.rig.ada], refs: ['far'] });
    sortAccount(r.rig.root.store, far.id, {
      labels: { 'far-label': { when: ['identifier far'], rights: { [READ]: 'auto' } } },
    });
  };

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

  it('(a) with the window full, a listed resource the mission does not reach is refused label-not-in-mission alike wherever it is, never rate-limited', async () => {
    label(100);
    await farAccount();
    mission = await r.issued(['staging']);
    await fill();
    const shapes = new Set<string>();
    for (const args of Object.values(NOT_REACHED)) {
      const body = await read(args);
      expect(body.error?.data?.code).toBe('label-not-in-mission');
      expect(body.error?.data).not.toHaveProperty('retry_after_seconds');
      shapes.add(refusalShape(body));
    }
    expect(shapes.size).toBe(1);
    // The window stays full for what the mission reaches.
    expectRateLimited(await read(ON_STAGING));
  });

  it('(a) off the account: with the window full, a space on another account or on none gets the same refusal as one the mission does not reach, never rate-limited (P852; the 5.x plugin named it until step 17a)', async () => {
    label(100);
    await farAccount();
    mission = await r.issued(['staging']);
    await fill();
    const common = refusalShape(await read(NOT_REACHED['in Unsorted']));
    for (const args of Object.values(ELSEWHERE)) {
      const body = await read(args);
      expect(body.error?.data?.code).toBe('label-not-in-mission');
      expect(body.error?.data).not.toHaveProperty('retry_after_seconds');
      expect(refusalShape(body)).toBe(common);
    }
    expectRateLimited(await read(ON_STAGING));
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

  it('(b) under the ceiling the refusals apply, and a call refused on a resource the mission does not reach consumes nothing of the window', async () => {
    label(100);
    mission = await r.issued(['staging']);
    for (let n = 0; n < CEILING + 1; n += 1) {
      for (const args of Object.values(NOT_REACHED)) {
        const body = await read(args);
        expect(body.error?.data?.code).toBe('label-not-in-mission');
        expect(typeof body.error?.data?.request_id).toBe('string');
      }
    }
    // Nothing reached the service: the two reads the ceiling allows still pass.
    await fill();
    expectRateLimited(await read(ON_STAGING));
  });
});
