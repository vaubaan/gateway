/**
 * Shares and the `orphaned` state end to end (spec §3.1, §2.3, §7.3, §7.8;
 * §10 "Integration … share, issuance, … revocation flows, `orphaned`
 * states"), on the real composition root with the `:memory:` store: the
 * owner shares the account, the beneficiary issues on it as the owner may,
 * and while the authority is missing the mission is `orphaned` and every
 * call is refused `mission-inactive`. The
 * state is derived, never stored: when the authority comes back the same
 * token serves again, with its mission log and counters (feature P2.2b).
 */
import { REFUSAL_RPC_CODE } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatUtc } from '../../../src/server/requests';
import { ShareError } from '../../../src/server/shares';
import { line, type RpcBody } from '../../support/execution/testing';
import { NO_FILTER } from '../audit/support';
import { authorityRig, PURGE, READ, WRITE_STAGING, type AuthorityRig } from './support';

function inactive(body: RpcBody): Record<string, unknown> {
  expect(body.error?.code).toBe(REFUSAL_RPC_CODE);
  expect(body.error?.data?.code).toBe('mission-inactive');
  return body.error?.data ?? {};
}

describe('share → issue → revoke → orphaned', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
  });
  afterEach(async () => {
    await rig.close();
  });

  const shareToBob = async () =>
    rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
      target: { kind: 'user', email: 'bob@example.com' },
    });

  it('runs the whole chain: the beneficiary holds the whole account, and loses the mission with the share', async () => {
    // Before any share, Bob holds nothing on Ada's account.
    expect(await rig.root.missions.service.issuanceContext(rig.bob)).toEqual([]);

    // The owner shares the account.
    const shared = await shareToBob();
    expect(shared).toMatchObject({ created: true, targetLabel: 'bob@example.com' });

    // The beneficiary sees it under "Shared with you".
    const received = await rig.root.shares.service.received(await rig.actor(rig.bob));
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ ownerLabel: 'ada@example.com', via: 'you' });

    // …and may accept on it what the owner may.
    const context = await rig.root.missions.service.issuanceContext(rig.bob);
    const [held] = await rig.root.missions.service.issuanceContext(rig.ada);
    expect(context.map((c) => [c.id, c.labels])).toEqual([[rig.account.id, held?.labels]]);
    const mission = await rig.issueFor(rig.bob, [PURGE, READ, WRITE_STAGING]);
    expect((await rig.read(mission)).result).toBeDefined();

    // The owner revokes the share: the mission is orphaned at once…
    const revoked = await rig.root.shares.service.revoke(
      await rig.actor(rig.ada),
      shared.share.id,
      shared.share.accountId,
    );
    expect(revoked).toMatchObject({ share: { status: 'revoked' }, orphaned: 1 });
    expect(await rig.statusOf(mission)).toBe('orphaned');
    // …as a derived state: the store still holds `active`.
    expect(await rig.storedStatusOf(mission)).toBe('active');
    const orphanEntries = await rig.adminEntries('mission-orphaned');
    expect(orphanEntries).toHaveLength(1);
    expect(orphanEntries[0]).toMatchObject({
      user_id: rig.ada.id,
      object: { type: 'mission', id: mission.mission.id },
      before: { status: 'active' },
      after: {
        status: 'orphaned',
        cause: 'authority-lost',
        account_id: rig.account.id,
        uncovered: [PURGE, READ, WRITE_STAGING],
      },
    });

    // …and every call is refused `mission-inactive(orphaned)`, with the reason.
    const before = rig.depot.calls.length;
    const refusal = inactive(await rig.read(mission));
    expect(refusal.status).toBe('orphaned');
    expect(String(refusal.reason)).toMatch(/authority/);
    expect(String(refusal.hint)).toContain('orphaned');
    expect(rig.depot.calls).toHaveLength(before);

    const { body: listed } = await rig.rpc(mission.token, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/list',
    });
    expect(listed.error?.data).toMatchObject({ code: 'mission-inactive', status: 'orphaned' });
    const catalog = await rig.root.execution.handlers.catalog(
      new Request('https://gateway.example.com/mcp/catalog', {
        headers: { authorization: `Bearer ${mission.token}` },
      }),
    );
    expect(catalog.status).toBe(403);

    // Bob holds nothing any more, so nothing new can be issued either.
    expect(await rig.root.missions.service.issuanceContext(rig.bob)).toEqual([]);
    expect(await rig.root.shares.service.received(await rig.actor(rig.bob))).toEqual([]);
    // The owner's own missions never depended on the share: the same label, picked by the owner.
    const owners = await rig.issueFor(rig.ada, [PURGE, READ, WRITE_STAGING]);
    expect((await rig.read(owners)).result).toBeDefined();
  });

  it('needs one share only: leaving a group that also received it changes nothing', async () => {
    const team = await rig.root.groups.service.create(rig.operator.id, 'depot-team');
    await rig.root.groups.service.addMember(rig.operator.id, team.id, 'bob@example.com');
    await shareToBob();
    await rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
      target: { kind: 'group', groupId: team.id },
    });
    const mission = await rig.issueFor(rig.bob, [READ, WRITE_STAGING]);
    const received = await rig.root.shares.service.received(await rig.actor(rig.bob));
    expect(received.map((r) => r.via).sort()).toEqual(['group depot-team', 'you']);

    // The operator removes Bob from the group: the direct share still gives the whole account.
    const removal = await rig.root.groups.service.removeMember(
      rig.operator.id,
      team.id,
      rig.bob.id,
    );
    expect(removal.orphaned).toBe(0);
    expect(await rig.statusOf(mission)).toBe('active');
    expect((await rig.read(mission)).result).toBeDefined();
  });

  it('is seen by the door itself when nobody watched: authority is never snapshotted in a mission', async () => {
    const team = await rig.root.store.groups.getOrCreate('depot-team', 'local', null);
    await rig.root.store.groups.addMember(team.id, rig.bob.id);
    await rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
      target: { kind: 'group', groupId: team.id },
    });
    const mission = await rig.issueFor(rig.bob, [READ]);
    expect((await rig.read(mission)).result).toBeDefined();

    // The membership changes straight in the store: no service, no watch, no event.
    await rig.root.store.groups.removeMember(team.id, rig.bob.id);

    // Every reader derives the state at once: the door, and the creator's page.
    expect(inactive(await rig.read(mission)).status).toBe('orphaned');
    expect(await rig.statusOf(mission)).toBe('orphaned');
    expect(await rig.storedStatusOf(mission)).toBe('active');
    // No human was behind that detection: the call is audited, no admin entry names anyone.
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
    const calls = await rig.root.store.audit.list({ missionId: mission.mission.id, kind: 'call' });
    expect(calls.at(-1)).toMatchObject({ decision: 'refused', refusal_code: 'mission-inactive' });
  });

  describe('`orphaned` is derived and reversible (spec §2.3)', () => {
    /** The mission log and its counters, as the store holds them. */
    const sessionOf = async (mission: { mission: { id: string } }) => {
      const missionLog = await rig.root.store.missionLogs.getByMission(mission.mission.id);
      if (!missionLog) throw new Error('the mission has no mission log yet');
      const counters = await rig.root.store.missionLogs.counters(missionLog.id);
      return {
        id: missionLog.id,
        createdAt: missionLog.createdAt,
        consumed: Object.fromEntries(counters.map((c) => [c.riskId, c.consumed])),
      };
    };

    it('lose → refused → regain: the same token serves the next call, with the same mission log and counters', async () => {
      const first = await shareToBob();
      const mission = await rig.issueFor(rig.bob, [READ]);
      expect((await rig.read(mission)).result).toBeDefined();
      expect((await rig.read(mission)).result).toBeDefined();
      const before = await sessionOf(mission);
      expect(before.consumed).toEqual({ [READ]: 2 });

      // Lost: the owner revokes the share.
      const revoked = await rig.root.shares.service.revoke(
        await rig.actor(rig.ada),
        first.share.id,
        first.share.accountId,
      );
      expect(revoked.orphaned).toBe(1);
      expect(await rig.statusOf(mission)).toBe('orphaned');
      const upstream = rig.depot.calls.length;
      expect(inactive(await rig.read(mission)).status).toBe('orphaned');
      expect(inactive(await rig.read(mission)).status).toBe('orphaned');
      expect(rig.depot.calls).toHaveLength(upstream);
      // A refused call consumes nothing and the verdict was written nowhere.
      expect(await sessionOf(mission)).toEqual(before);
      expect(await rig.storedStatusOf(mission)).toBe('active');

      // Regained: the owner shares again.
      const again = await shareToBob();
      expect(again).toMatchObject({ created: true, restored: 1 });
      expect(await rig.statusOf(mission)).toBe('active');

      // The very same Bearer, the very same mission log, the counters where they were.
      expect((await rig.read(mission)).result).toBeDefined();
      expect(rig.depot.calls).toHaveLength(upstream + 1);
      const after = await sessionOf(mission);
      expect(after.id).toBe(before.id);
      expect(after.createdAt).toBe(before.createdAt);
      expect(after.consumed).toEqual({ [READ]: 3 });
      const tokens = await rig.root.store.missions.listTokens(mission.mission.id);
      expect(tokens.map((t) => [t.prefix, t.status])).toEqual([[mission.prefix, 'active']]);

      // Both human acts are in the audit, each with its author; the calls between them too.
      expect(await rig.adminEntries('mission-orphaned')).toMatchObject([
        { user_id: rig.ada.id, object: { id: mission.mission.id } },
      ]);
      expect(await rig.adminEntries('mission-restored')).toMatchObject([
        {
          user_id: rig.ada.id,
          object: { type: 'mission', id: mission.mission.id },
          before: {
            status: 'orphaned',
            cause: 'authority-lost',
            account_id: rig.account.id,
            uncovered: [READ],
          },
          after: { status: 'active' },
        },
      ]);
      const calls = await rig.root.store.audit.list({
        missionId: mission.mission.id,
        kind: 'call',
      });
      expect(calls.map((e) => (e.kind === 'call' ? e.decision : e.kind))).toEqual([
        'allowed',
        'allowed',
        'refused',
        'refused',
        'allowed',
      ]);
    });

    it('is detected by the door in both directions without any administrative entry', async () => {
      const team = await rig.root.store.groups.getOrCreate('depot-team', 'local', null);
      await rig.root.store.groups.addMember(team.id, rig.bob.id);
      await rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
        target: { kind: 'group', groupId: team.id },
      });
      const mission = await rig.issueFor(rig.bob, [READ]);
      expect((await rig.read(mission)).result).toBeDefined();

      // The membership goes and comes back straight in the store: no service, no watch.
      await rig.root.store.groups.removeMember(team.id, rig.bob.id);
      expect(inactive(await rig.read(mission)).status).toBe('orphaned');
      await rig.root.store.groups.addMember(team.id, rig.bob.id);
      expect((await rig.read(mission)).result).toBeDefined();

      expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
      expect(await rig.adminEntries('mission-restored')).toEqual([]);
      expect(await rig.storedStatusOf(mission)).toBe('active');
    });

    it('a group membership the operator returns restores the missions it grounded', async () => {
      const team = await rig.root.groups.service.create(rig.operator.id, 'depot-team');
      await rig.root.groups.service.addMember(rig.operator.id, team.id, 'bob@example.com');
      await rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
        target: { kind: 'group', groupId: team.id },
      });
      const mission = await rig.issueFor(rig.bob, [READ]);

      await rig.root.groups.service.removeMember(rig.operator.id, team.id, rig.bob.id);
      expect(inactive(await rig.read(mission)).status).toBe('orphaned');

      const added = await rig.root.groups.service.addMember(
        rig.operator.id,
        team.id,
        'bob@example.com',
      );
      expect(added.restored).toBe(1);
      expect((await rig.read(mission)).result).toBeDefined();
      expect(await rig.adminEntries('mission-restored')).toMatchObject([
        { user_id: rig.operator.id, object: { id: mission.mission.id } },
      ]);
    });

    it('a revoked account never comes back: its missions stay orphaned whatever is shared afterwards', async () => {
      await shareToBob();
      const bobs = await rig.issueFor(rig.bob, [READ]);
      const adas = await rig.issueFor(rig.ada, [READ]);
      await rig.root.accounts.service.revoke(await rig.actor(rig.ada), rig.account.id);

      // The service refuses to share a revoked account…
      await expect(shareToBob()).rejects.toMatchObject({
        code: 'account-revoked',
      });
      // …and a share written behind its back grounds nothing either.
      await rig.root.store.shares.create({
        accountId: rig.account.id,
        target: { kind: 'user', id: rig.bob.id },
        createdByUserId: rig.ada.id,
      });
      for (const mission of [bobs, adas]) {
        expect(inactive(await rig.read(mission)).status).toBe('orphaned');
        expect(await rig.statusOf(mission)).toBe('orphaned');
      }
      const detail = await rig.root.missions.service.get(rig.bob, bobs.mission.id);
      expect(detail?.orphan).toMatchObject({
        cause: 'account-revoked',
        account_id: rig.account.id,
      });
      expect(await rig.adminEntries('mission-restored')).toEqual([]);
    });

    it('a revoked mission and an expired mission are unaffected by the authority coming or going', async () => {
      const first = await shareToBob();
      const revokedMission = await rig.issueFor(rig.bob, [READ], 'Revoked');
      const expiredMission = await rig.issueFor(rig.bob, [READ], 'Expired');
      await rig.root.missions.service.revoke(rig.bob, revokedMission.mission.id);
      await rig.root.store.missions.setStatus(expiredMission.mission.id, 'expired');

      await rig.root.shares.service.revoke(
        await rig.actor(rig.ada),
        first.share.id,
        first.share.accountId,
      );
      expect(await rig.statusOf(revokedMission)).toBe('revoked');
      expect(await rig.statusOf(expiredMission)).toBe('expired');
      expect(inactive(await rig.read(expiredMission)).status).toBe('expired');

      expect(await shareToBob()).toMatchObject({ restored: 0 });
      expect(await rig.statusOf(revokedMission)).toBe('revoked');
      expect(inactive(await rig.read(revokedMission)).status).toBe('revoked');
      expect(inactive(await rig.read(expiredMission)).status).toBe('expired');
      // Neither was ever orphaned or restored: no entry names them.
      expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
      expect(await rig.adminEntries('mission-restored')).toEqual([]);
    });

    it('while orphaned: no edit, no rotation, no decision on a claim; all of them are back with the authority', async () => {
      const first = await shareToBob();
      const mission = await rig.issueFor(rig.bob, [READ], 'Tight', (id) => line(id, 1));
      expect((await rig.read(mission)).result).toBeDefined();
      // The quota is spent: the next call opens a claim.
      const exhausted = await rig.read(mission);
      expect(exhausted.error?.data?.code).toBe('budget-exhausted');
      const [claim] = await rig.root.requests.service.inbox(rig.bob);
      if (!claim) throw new Error('expected an open claim');

      await rig.root.shares.service.revoke(
        await rig.actor(rig.ada),
        first.share.id,
        first.share.accountId,
      );
      const { service } = rig.root.missions;
      expect(await editAsIs(rig, mission.mission.id)).toEqual({
        ok: false,
        reason: 'inactive',
        state: 'orphaned',
      });
      expect(await service.rotate(rig.bob, mission.mission.id)).toEqual({
        ok: false,
        reason: 'inactive',
        state: 'orphaned',
      });
      // Bob lost the account with his share: Ada, who owns it, answers its requests now.
      expect((await rig.root.requests.service.view(rig.bob, claim.id)).outcome).toBe('forbidden');
      const viewed = await rig.root.requests.service.view(rig.ada, claim.id);
      if (viewed.outcome !== 'ok' || viewed.view.kind !== 'claim') {
        throw new Error('expected the claim view');
      }
      const { view } = viewed;
      expect(view.mission.state).toBe('orphaned');
      expect(view.options.find((o) => o.resolution === 'reset-period')?.unavailable).toEqual({
        code: 'mission-closed',
        message: expect.stringContaining('orphaned') as string,
      });
      expect(
        await rig.root.requests.service.decide(rig.ada, claim.id, { resolution: 'reset-period' }),
      ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'mission-closed' } });

      // The authority is back: the same claim is granted, and the mission serves again.
      await shareToBob();
      expect(
        await rig.root.requests.service.decide(rig.bob, claim.id, { resolution: 'reset-period' }),
      ).toMatchObject({ ok: true });
      expect((await rig.read(mission)).result).toBeDefined();
      expect(await editAsIs(rig, mission.mission.id)).toMatchObject({ ok: true });
    });
  });

  it('lets the creator close an orphaned mission for good: no edit, the creator revokes', async () => {
    const { share } = await shareToBob();
    const mission = await rig.issueFor(rig.bob, [READ]);
    await rig.root.shares.service.revoke(await rig.actor(rig.ada), share.id, share.accountId);

    const { service } = rig.root.missions;
    expect(await editAsIs(rig, mission.mission.id)).toEqual({
      ok: false,
      reason: 'inactive',
      state: 'orphaned',
    });
    expect(await service.revoke(rig.bob, mission.mission.id)).toMatchObject({
      ok: true,
      mission: { status: 'revoked' },
    });
    expect(inactive(await rig.read(mission)).status).toBe('revoked');
    expect(await rig.storedStatusOf(mission)).toBe('revoked');
    // Revoked is stored and terminal: the authority coming back changes nothing.
    expect(await shareToBob()).toMatchObject({ restored: 0 });
    expect(await rig.statusOf(mission)).toBe('revoked');
  });

  it('orphans the missions of a creator the IdP removed', async () => {
    await shareToBob();
    const mission = await rig.issueFor(rig.bob, [READ]);
    await rig.root.store.users.markRemoved(rig.bob.id);
    expect(inactive(await rig.read(mission)).status).toBe('orphaned');
  });

  it('orphans every mission of an account its owner revokes, the owner’s own included', async () => {
    await shareToBob();
    const bobs = await rig.issueFor(rig.bob, [READ]);
    const adas = await rig.issueFor(rig.ada, [READ, PURGE]);

    await rig.root.accounts.service.revoke(await rig.actor(rig.ada), rig.account.id);

    expect(await rig.statusOf(bobs)).toBe('orphaned');
    expect(await rig.statusOf(adas)).toBe('orphaned');
    const entries = await rig.adminEntries('mission-orphaned');
    expect(entries.map((e) => (e.after as { cause: string }).cause)).toEqual([
      'account-revoked',
      'account-revoked',
    ]);
    expect(inactive(await rig.read(adas)).status).toBe('orphaned');
  });

  it('shows each side its own half in the Audit: share acts to the owner, the orphaning to the creator', async () => {
    const { share } = await shareToBob();
    const mission = await rig.issueFor(rig.bob, [READ]);
    await rig.root.shares.service.revoke(await rig.actor(rig.ada), share.id, share.accountId);

    const actsSeenBy = async (user: typeof rig.ada, isOperator = false) => {
      const { entries } = await rig.root.audit.query.search(
        { kind: 'user', user, groups: [], isOperator },
        { ...NO_FILTER },
      );
      return entries.flatMap((e) => (e.kind === 'admin' ? [`${e.act}:${e.object.id}`] : [])).sort();
    };
    // The owner of the account: what happened to its shares.
    expect(await actsSeenBy(rig.ada)).toEqual(
      [`share-created:${share.id}`, `share-revoked:${share.id}`].sort(),
    );
    // The creator of the mission: its issuance, and why it stopped.
    expect(await actsSeenBy(rig.bob)).toEqual(
      [`mission-issued:${mission.mission.id}`, `mission-orphaned:${mission.mission.id}`].sort(),
    );
    // An operator reads every administrative act (the boot's `administrators-seeded` included).
    expect(await actsSeenBy(rig.operator, true)).toHaveLength(5);
  });

  describe('whoever holds the account shares (one level of rights)', () => {
    it('answers "not found" to someone who does not hold it, and shares on for a beneficiary', async () => {
      const ops = await rig.actor(rig.operator);
      const service = rig.root.shares.service;
      await expect(
        service.share(ops, rig.account.id, {
          target: { kind: 'user', email: 'bob@example.com' },
        }),
      ).rejects.toMatchObject({ code: 'not-found' });
      await expect(service.contextFor(ops, rig.account.id)).rejects.toBeInstanceOf(ShareError);
      const { share } = await shareToBob();
      await expect(service.revoke(ops, share.id, share.accountId)).rejects.toMatchObject({
        code: 'not-found',
      });
      const bob = await rig.actor(rig.bob);
      const onward = await service.share(bob, rig.account.id, {
        target: { kind: 'user', email: 'ops@example.com' },
      });
      expect(onward).toMatchObject({ created: true, basis: 'share' });
      expect(
        (await rig.root.store.shares.get({ accountId: share.accountId, shareId: share.id }))
          ?.status,
      ).toBe('active');
      expect(await rig.adminEntries('share-revoked')).toEqual([]);
    });

    it('lets every current member of an owner group share', async () => {
      const admins = await rig.root.groups.service.create(rig.operator.id, 'depot-admins');
      await rig.root.groups.service.addMember(rig.operator.id, admins.id, 'ada@example.com');
      await rig.root.groups.service.addMember(rig.operator.id, admins.id, 'ops@example.com');
      await rig.root.accounts.service.transfer(await rig.actor(rig.ada), rig.account.id, admins.id);
      const outcome = await rig.root.shares.service.share(
        await rig.actor(rig.operator),
        rig.account.id,
        { target: { kind: 'user', email: 'bob@example.com' } },
      );
      expect(outcome.share.createdByUserId).toBe(rig.operator.id);
    });
  });
});

/**
 * A request does not wait for the authority (handbook requests, Traps, "A request of
 * an orphaned mission still expires"): its clock keeps running while the mission reads
 * `orphaned`, the sweeper expires it on the normal `requests.expiry` delay and erases
 * its sealed arguments, and once the authority is back the executor's next refused
 * call opens a new one.
 */
describe('a request on an orphaned mission still expires on the normal delay', () => {
  const EXPIRY_MS = 10 * 60_000;
  let rig: AuthorityRig;

  beforeEach(async () => {
    // The instance runs on the system clock: only `Date` is faked, timers stay real.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-13T09:00:00.000Z') });
    rig = await authorityRig({ env: { VAUBAAN_REQUEST_EXPIRY: '10m' } });
  });
  afterEach(async () => {
    await rig.close();
    vi.useRealTimers();
  });

  const shareToBob = async () =>
    rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
      target: { kind: 'user', email: 'bob@example.com' },
    });
  const requestEvents = async (missionId: string) => {
    const missionLog = await rig.root.store.missionLogs.getByMission(missionId);
    if (!missionLog) return [];
    return (await rig.root.store.missionLogs.listEvents(missionLog.id, { kinds: ['request'] })).map(
      (event) => event.details,
    );
  };

  it('a claim: orphaned, swept past its expiry, not-open once the authority is back, and the replay opens a new one', async () => {
    const first = await shareToBob();
    const mission = await rig.issueFor(rig.bob, [READ], 'Tight', (id) => line(id, 1));
    expect((await rig.read(mission)).result).toBeDefined();
    expect((await rig.read(mission)).error?.data?.code).toBe('budget-exhausted');
    const [claim] = await rig.root.requests.service.inbox(rig.bob);
    if (!claim) throw new Error('expected an open claim');

    await rig.root.shares.service.revoke(
      await rig.actor(rig.ada),
      first.share.id,
      first.share.accountId,
    );
    // The page states the limit: the request can be granted until it expires. Bob lost the
    // account with his share; Ada, who owns it, reads it.
    const viewed = await rig.root.requests.service.view(rig.ada, claim.id);
    if (viewed.outcome !== 'ok' || viewed.view.kind !== 'claim') throw new Error('claim view');
    expect(viewed.view.mission.state).toBe('orphaned');
    expect(
      viewed.view.options.find((o) => o.resolution === 'reset-period')?.unavailable?.message,
    ).toContain(`until it expires (${formatUtc(claim.expires_at)})`);

    // Nothing pauses the request: the sweeper expires it on the normal delay.
    vi.setSystemTime(Date.now() + EXPIRY_MS - 1_000);
    expect(await rig.root.requests.service.sweep()).toBe(0);
    vi.setSystemTime(Date.now() + 2_000);
    expect(await rig.statusOf(mission)).toBe('orphaned');
    expect(await rig.root.requests.service.sweep()).toBe(1);
    expect((await rig.root.store.requests.getById(claim.id))?.state).toBe('expired');
    expect(await requestEvents(mission.mission.id)).toContainEqual({
      request_id: claim.id,
      request_kind: 'claim',
      state: 'expired',
    });

    // The authority is back: the expired claim is not granted any more…
    expect(await shareToBob()).toMatchObject({ restored: 1 });
    expect(
      await rig.root.requests.service.decide(rig.bob, claim.id, { resolution: 'reset-period' }),
    ).toEqual({ ok: false, reason: 'not-open', state: 'expired' });
    expect(await rig.root.requests.service.inbox(rig.bob)).toEqual([]);

    // …and the executor's next refused call opens a new one, which is.
    expect((await rig.read(mission)).error?.data?.code).toBe('budget-exhausted');
    const [again] = await rig.root.requests.service.inbox(rig.bob);
    expect(again?.id).toBeDefined();
    expect(again?.id).not.toBe(claim.id);
    expect(
      await rig.root.requests.service.decide(rig.bob, again?.id ?? '', {
        resolution: 'reset-period',
      }),
    ).toMatchObject({ ok: true });
    expect((await rig.read(mission)).result).toBeDefined();
  });

  it('an approval request: its sealed arguments are erased at the expiry, never held until the authority returns', async () => {
    const first = await shareToBob();
    const mission = await rig.issueFor(rig.bob, [PURGE], 'Gated', (id) =>
      line(id, 5, { gate: 'approval' }),
    );
    const purge = () => rig.call(mission, 'depot__purge', { space: 'scratch' });
    const blobOf = (id: string) =>
      rig.root.store.db
        .prepare<[string], { args_blob: Buffer | null }>(
          'SELECT args_blob FROM requests WHERE id = ?',
        )
        .get(id)?.args_blob;

    expect((await purge()).error?.data?.code).toBe('approval-required');
    const [request] = await rig.root.requests.service.inbox(rig.bob);
    if (!request) throw new Error('expected an open approval request');
    expect(blobOf(request.id)).toBeInstanceOf(Buffer);

    await rig.root.shares.service.revoke(
      await rig.actor(rig.ada),
      first.share.id,
      first.share.accountId,
    );
    expect((await purge()).error?.data).toMatchObject({
      code: 'mission-inactive',
      status: 'orphaned',
    });
    // While orphaned and open: only a refusal can be recorded, and the page says until when.
    // Bob lost the account with his share; Ada, who owns it, answers.
    const viewed = await rig.root.requests.service.view(rig.ada, request.id);
    if (viewed.outcome !== 'ok' || viewed.view.kind !== 'approval')
      throw new Error('approval view');
    expect(viewed.view.mission.state).toBe('orphaned');
    expect(viewed.view.call.arguments).toEqual({ space: 'scratch' });
    expect(viewed.view.options.filter((o) => !o.unavailable).map((o) => o.resolution)).toEqual([
      'refuse',
    ]);
    expect(
      viewed.view.options.find((o) => o.resolution === 'grant')?.unavailable?.message,
    ).toContain(`until it expires (${formatUtc(request.expires_at)})`);
    expect(
      await rig.root.requests.service.decide(rig.ada, request.id, { resolution: 'grant' }),
    ).toMatchObject({ ok: false, reason: 'invalid', problem: { code: 'mission-closed' } });
    expect(blobOf(request.id)).toBeInstanceOf(Buffer);

    // Past the expiry the sweeper erases the arguments, orphaned mission or not (spec §3.5).
    vi.setSystemTime(Date.now() + EXPIRY_MS + 1_000);
    expect(await rig.statusOf(mission)).toBe('orphaned');
    expect(await rig.root.requests.service.sweep()).toBe(1);
    expect(await rig.root.store.requests.getById(request.id)).toMatchObject({
      state: 'expired',
      hasArguments: false,
    });
    expect(blobOf(request.id)).toBeNull();
    expect(await requestEvents(mission.mission.id)).toContainEqual({
      request_id: request.id,
      request_kind: 'approval',
      state: 'expired',
    });

    // The authority is back: nothing is left to grant on the expired request…
    expect(await shareToBob()).toMatchObject({ restored: 1 });
    expect(
      await rig.root.requests.service.decide(rig.bob, request.id, { resolution: 'grant' }),
    ).toEqual({ ok: false, reason: 'not-open', state: 'expired' });
    expect(await rig.root.store.approvals.getByRequest(request.id)).toBeNull();

    // …the replay is refused again and opens a new request, which is granted and consumed.
    expect((await purge()).error?.data?.code).toBe('approval-required');
    const [again] = await rig.root.requests.service.inbox(rig.bob);
    expect(again?.id).toBeDefined();
    expect(again?.id).not.toBe(request.id);
    expect(
      await rig.root.requests.service.decide(rig.bob, again?.id ?? '', { resolution: 'grant' }),
    ).toMatchObject({ ok: true });
    expect((await purge()).result).toBeDefined();
  });
});

/** Bob edits his mission: a new end, so an open edit writes a version. */
let editDay = 0;
async function editAsIs(rig: AuthorityRig, missionId: string) {
  const { service } = rig.root.missions;
  const view = await service.editView(rig.bob, missionId);
  if (!view) throw new Error('expected the edit view');
  editDay += 1;
  const expires = new Date(Date.parse('2099-01-01T00:00:00.000Z') + editDay * 86_400_000);
  return service.edit(rig.bob, missionId, {
    draft: { ...view.draft, expires_at: expires.toISOString() },
    revision: view.revision,
  });
}
