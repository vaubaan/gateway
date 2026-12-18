/**
 * Characterization of today's behaviour: the mission's shared counter (spec
 * vaubaan-gateway-03-authority "One count per mission, however many agents or tokens"),
 * driven through the real MCP door with the Depot fixture plugin. A mission holds one
 * mission log (`mission_logs`, one row per mission), and its counters
 * (`mission_log_counters`) are keyed by mission log, holding (the mission's pick of a
 * label), risk and period start — never by token. Every key of the mission, the creator's,
 * a named one, a member's, draws on the same count; a new key does not reset it.
 *
 * These assertions describe the code as it is, not the target. The refactor lots are
 * expected to keep them: lot 3 removes `mission_members` (the member key below then becomes
 * whatever key a second person holds on the mission), and the count must stay one per
 * mission whoever holds the key.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { letReach } from '../../support/missions/reach';

import {
  DEPOT,
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';
import type { UserRecord } from '../../../src/server/store/types';

const READ = `${DEPOT}.read`;
const QUOTA = 3;

describe('the shared counter of a mission, as it behaves today', () => {
  let x: ExecutionInstance;
  let bob: UserRecord;

  beforeEach(async () => {
    x = await executionInstance();
    bob = await x.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
      displayName: 'Bob',
    });
  });
  afterEach(async () => {
    await x.close();
  });

  const read = (mission: IssuedMission, space = 'app-staging') =>
    x.call(mission, `${DEPOT}__read_item`, { space });
  const outcome = (body: RpcBody) =>
    (body.error?.data?.code as string | undefined) ?? (body.result ? 'ok' : 'no-result');
  const countersOf = async (missionId: string) => {
    const log = await x.root.store.missionLogs.getByMission(missionId);
    return log ? x.root.store.missionLogs.counters(log.id) : [];
  };

  /** Ada's mission with a read quota of QUOTA, its first key, a named key and a key Bob made. */
  async function missionWithThreeKeys() {
    const mission = await x.issue({
      policy: [line(READ, QUOTA)],
      spaces: ['app-staging', 'scratch'],
    });
    const named = await x.root.missions.tokens.createToken(x.ada, mission.mission.id, 'ci');
    if (!named.ok) throw new Error(`named token refused: ${JSON.stringify(named)}`);
    await letReach(x.root.store, mission.mission.id, bob.id);
    const member = await x.root.missions.tokens.createToken(bob, mission.mission.id, 'Bob laptop');
    if (!member.ok) throw new Error(`member token refused: ${JSON.stringify(member)}`);
    return {
      creator: mission,
      named: { ...mission, token: named.token.secret, prefix: named.token.prefix },
      member: { ...mission, token: member.token.secret, prefix: member.token.prefix },
    };
  }

  it('the first key, a named key and Bob’s key draw on one count; the next call is refused from each of them', async () => {
    const keys = await missionWithThreeKeys();
    expect(outcome(await read(keys.creator))).toBe('ok');
    expect(outcome(await read(keys.named))).toBe('ok');
    expect(outcome(await read(keys.member, 'scratch'))).toBe('ok');

    for (const key of [keys.member, keys.named, keys.creator]) {
      expect(outcome(await read(key))).toBe('budget-exhausted');
    }
    // Three calls reached the service; the refused ones did not.
    expect(x.depot.calls).toHaveLength(QUOTA);
    // One mission log, one counter row: the mission's, for its label and the risk.
    const counters = await countersOf(keys.creator.mission.id);
    expect(counters).toHaveLength(1);
    expect(counters[0]).toMatchObject({ riskId: READ, consumed: QUOTA });
  });

  it('keys a counter row by mission log, holding, risk and period: no token in it', async () => {
    const keys = await missionWithThreeKeys();
    await read(keys.creator);
    await read(keys.member);
    const [counter] = await countersOf(keys.creator.mission.id);
    const log = await x.root.store.missionLogs.getByMission(keys.creator.mission.id);
    expect(Object.keys(counter!).sort()).toEqual(
      ['consumed', 'holdingId', 'missionLogId', 'periodStart', 'riskId'].sort(),
    );
    expect(counter).toMatchObject({ missionLogId: log!.id, riskId: READ, consumed: 2 });
  });

  it('a new key does not reset the count: Bob’s rotated key, and a new named key, find it exhausted', async () => {
    const keys = await missionWithThreeKeys();
    for (let i = 0; i < QUOTA; i += 1) expect(outcome(await read(keys.member))).toBe('ok');
    expect(outcome(await read(keys.member))).toBe('budget-exhausted');

    const bobs = (await x.root.store.missions.listTokens(keys.creator.mission.id)).find(
      (t) => t.prefix === keys.member.prefix,
    );
    if (!bobs) throw new Error('expected Bob’s key');
    const rotated = await x.root.missions.tokens.replaceToken(
      bob,
      keys.creator.mission.id,
      bobs.id,
    );
    if (!rotated.ok) throw new Error('rotation refused');
    expect(rotated.rotated).toBe(true);
    const another = await x.root.missions.tokens.createToken(
      x.ada,
      keys.creator.mission.id,
      'nightly',
    );
    if (!another.ok) throw new Error('named token refused');
    for (const token of [rotated.token.secret, another.token.secret]) {
      expect(outcome(await read({ ...keys.creator, token }))).toBe('budget-exhausted');
    }
    expect((await countersOf(keys.creator.mission.id))[0]?.consumed).toBe(QUOTA);
  });

  it('counts each label a mission picks apart, whichever key calls', async () => {
    sortAccount(x.root.store, x.account.id, {
      labels: {
        stg: { when: ['identifier app-staging'], rights: { [READ]: { quota: 2 } } },
        scr: { when: ['identifier scratch'], rights: { [READ]: { quota: 2 } } },
      },
    });
    const issued = await x.root.missions.service.issue(x.ada, {
      name: 'Two labels',
      accounts: [{ account_id: x.account.id, labels: ['stg', 'scr'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const creator: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const named = await x.root.missions.tokens.createToken(x.ada, issued.mission.id, 'ci');
    if (!named.ok) throw new Error('named token refused');
    const second: IssuedMission = { ...creator, token: named.token.secret };

    expect(outcome(await read(creator, 'app-staging'))).toBe('ok');
    expect(outcome(await read(second, 'app-staging'))).toBe('ok');
    expect(outcome(await read(second, 'app-staging'))).toBe('budget-exhausted');
    // The other label's count is untouched by the first one's exhaustion.
    expect(outcome(await read(creator, 'scratch'))).toBe('ok');
    expect(outcome(await read(second, 'scratch'))).toBe('ok');
    expect(outcome(await read(creator, 'scratch'))).toBe('budget-exhausted');

    const counters = await countersOf(issued.mission.id);
    expect(counters).toHaveLength(2);
    expect(new Set(counters.map((c) => c.holdingId)).size).toBe(2);
    expect(counters.map((c) => [c.riskId, c.consumed])).toEqual([
      [READ, 2],
      [READ, 2],
    ]);
  });

  it('two missions on the same label keep two counts: the count is the mission’s, not the label’s', async () => {
    const first = await x.issue({ policy: [line(READ, QUOTA)], spaces: ['app-staging'] });
    const second = await x.issue({ policy: [line(READ, QUOTA)], spaces: ['app-staging'] });
    for (let i = 0; i < QUOTA; i += 1) expect(outcome(await read(first))).toBe('ok');
    expect(outcome(await read(first))).toBe('budget-exhausted');
    expect(outcome(await read(second))).toBe('ok');

    const firstLog = await x.root.store.missionLogs.getByMission(first.mission.id);
    const secondLog = await x.root.store.missionLogs.getByMission(second.mission.id);
    expect(firstLog!.id).not.toBe(secondLog!.id);
    expect((await countersOf(first.mission.id)).map((c) => c.consumed)).toEqual([QUOTA]);
    expect((await countersOf(second.mission.id)).map((c) => c.consumed)).toEqual([1]);
  });
});
