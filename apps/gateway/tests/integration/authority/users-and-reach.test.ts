/**
 * The users of an account and who reaches a mission, end to end (spec §2.2, §2.3, §3.1,
 * §7.3; ADR a-mission-is-reached-through-its-accounts-and-a-token-is-a-name), on the real
 * composition root with the `:memory:` store: Ada adds Bob as a user of her account, Bob
 * issues on it as she may, and when he is no user of it any more he no longer reaches the
 * mission — Ada still does, and the mission and its key keep serving. Reach is derived from
 * the users of its accounts, never stored; no verdict ever stops a mission whole.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { line } from '../../support/execution/testing';
import { NO_FILTER } from '../audit/support';
import { authorityRig, PURGE, READ, WRITE_STAGING, type AuthorityRig } from './support';

describe('add a user → issue → remove them: the mission keeps serving, reach follows the users', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
  });
  afterEach(async () => {
    await rig.close();
  });

  /** Ada adds Bob as a user of her account. */
  const addBob = async () =>
    rig.root.accounts.service.addUser(await rig.actor(rig.ada), rig.account.id, 'bob@example.com');
  /** Ada removes Bob from the users of her account. */
  const removeBob = async () =>
    rig.root.accounts.service.removeUser(await rig.actor(rig.ada), rig.account.id, rig.bob.id);

  it('runs the whole chain: a user added holds the whole account and reaches its missions; removed, he reaches none', async () => {
    // Before he is a user, Bob holds nothing on Ada's account.
    expect(await rig.root.missions.service.issuanceContext(rig.bob)).toEqual([]);

    // Ada adds him: he sees it among his accounts…
    await addBob();
    const mine = await rig.root.accounts.service.listFor(await rig.actor(rig.bob));
    expect(mine.map((v) => v.account.id)).toEqual([rig.account.id]);

    // …and may accept on it what Ada may.
    const context = await rig.root.missions.service.issuanceContext(rig.bob);
    const [held] = await rig.root.missions.service.issuanceContext(rig.ada);
    expect(context.map((c) => [c.id, c.labels])).toEqual([[rig.account.id, held?.labels]]);
    const mission = await rig.issueFor(rig.bob, [PURGE, READ, WRITE_STAGING]);
    expect((await rig.read(mission)).result).toBeDefined();
    // Both reach it: each is a user of its one account.
    const { service } = rig.root.missions;
    expect((await service.list(rig.bob)).map((m) => m.mission.id)).toEqual([mission.mission.id]);
    expect((await service.list(rig.ada)).map((m) => m.mission.id)).toEqual([mission.mission.id]);

    // Ada removes him: the mission is untouched…
    await removeBob();
    expect(await rig.statusOf(mission)).toBe('active');
    expect(await rig.storedStatusOf(mission)).toBe('active');
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
    expect(await rig.adminEntries('mission-account-lost')).toEqual([]);

    // …its key keeps working whoever made it (A3)…
    const before = rig.depot.calls.length;
    expect((await rig.read(mission)).result).toBeDefined();
    expect(rig.depot.calls).toHaveLength(before + 1);

    // …and Bob no longer reaches it: "not found", nothing listed, nothing editable.
    expect(await service.get(rig.bob, mission.mission.id)).toBeNull();
    expect(await service.list(rig.bob)).toEqual([]);
    expect(await service.editView(rig.bob, mission.mission.id)).toBeNull();
    expect(await service.rotate(rig.bob, mission.mission.id)).toMatchObject({
      ok: false,
      reason: 'not-found',
    });
    // Ada still reaches it, and may change it.
    expect((await service.get(rig.ada, mission.mission.id))?.mission.id).toBe(mission.mission.id);
    expect(await editAs(rig, rig.ada, mission.mission.id)).toMatchObject({ ok: true });

    // Bob holds nothing any more, so nothing new can be issued either.
    expect(await service.issuanceContext(rig.bob)).toEqual([]);
    expect(await rig.root.accounts.service.listFor(await rig.actor(rig.bob))).toEqual([]);
  });

  it('is read from the users at every check: a change straight in the store is seen at once, both ways', async () => {
    await addBob();
    const mission = await rig.issueFor(rig.bob, [READ]);
    const { service } = rig.root.missions;

    // Bob leaves the users straight in the store: no service, no watch, no event.
    await rig.root.store.accountUsers.remove(rig.account.id, rig.bob.id);
    expect(await service.get(rig.bob, mission.mission.id)).toBeNull();
    expect((await rig.read(mission)).result).toBeDefined();

    await rig.root.store.accountUsers.add(rig.account.id, rig.bob.id);
    expect((await service.get(rig.bob, mission.mission.id))?.mission.id).toBe(mission.mission.id);
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
    expect(await rig.adminEntries('mission-restored')).toEqual([]);
  });

  it('keeps the mission log and its counters whoever reaches it', async () => {
    await addBob();
    const mission = await rig.issueFor(rig.bob, [READ]);
    expect((await rig.read(mission)).result).toBeDefined();
    const missionLog = await rig.root.store.missionLogs.getByMission(mission.mission.id);
    await removeBob();
    expect((await rig.read(mission)).result).toBeDefined();
    await addBob();
    expect((await rig.read(mission)).result).toBeDefined();

    const after = await rig.root.store.missionLogs.getByMission(mission.mission.id);
    expect(after?.id).toBe(missionLog?.id);
    const counters = await rig.root.store.missionLogs.counters(after?.id ?? '');
    expect(Object.fromEntries(counters.map((c) => [c.riskId, c.consumed]))).toEqual({
      [READ]: 3,
    });
    const tokens = await rig.root.store.missions.listTokens(mission.mission.id);
    expect(tokens.map((t) => [t.prefix, t.status])).toEqual([[mission.prefix, 'active']]);
  });

  it('a revoked account takes no user, and its missions lose that part for good', async () => {
    await addBob();
    const bobs = await rig.issueFor(rig.bob, [READ]);
    const adas = await rig.issueFor(rig.ada, [READ, PURGE]);
    await rig.root.accounts.service.revoke(await rig.actor(rig.ada), rig.account.id);

    // The service adds nobody to a revoked account.
    await expect(
      rig.root.accounts.service.addUser(
        await rig.actor(rig.ada),
        rig.account.id,
        'ops@example.com',
      ),
    ).rejects.toMatchObject({ code: 'account-revoked' });
    for (const mission of [bobs, adas]) expect(await rig.statusOf(mission)).toBe('active');
    expect((await rig.read(bobs)).error?.data).toMatchObject({
      code: 'account-revoked',
      final: true,
    });
    const detail = await rig.root.missions.service.get(rig.bob, bobs.mission.id);
    expect(detail?.lost).toEqual([{ account_id: rig.account.id, cause: 'account-revoked' }]);
    const entries = await rig.adminEntries('mission-account-lost');
    expect(entries.map((e) => e.object.id).sort()).toEqual(
      [bobs.mission.id, adas.mission.id].sort(),
    );
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
  });

  it('a revoked mission and an expired mission are unaffected by users coming or going', async () => {
    await addBob();
    const revokedMission = await rig.issueFor(rig.bob, [READ], 'Revoked');
    const expiredMission = await rig.issueFor(rig.bob, [READ], 'Expired');
    await rig.root.missions.service.revoke(rig.bob, revokedMission.mission.id);
    await rig.root.store.missions.setStatus(expiredMission.mission.id, 'expired');

    await removeBob();
    expect(await rig.statusOf(revokedMission)).toBe('revoked');
    expect(await rig.statusOf(expiredMission)).toBe('expired');
    await addBob();
    expect(await rig.statusOf(revokedMission)).toBe('revoked');
    expect(await rig.statusOf(expiredMission)).toBe('expired');
  });

  it('a claim of a mission its creator no longer reaches is answered by a validator of the account', async () => {
    await addBob();
    const mission = await rig.issueFor(rig.bob, [READ], 'Tight', (id) => line(id, 1));
    expect((await rig.read(mission)).result).toBeDefined();
    expect((await rig.read(mission)).error?.data?.code).toBe('budget-exhausted');
    const [claim] = await rig.root.requests.service.inbox(rig.bob);
    if (!claim) throw new Error('expected an open claim');

    await removeBob();
    // Bob is no user of the account any more: Ada, its user, answers it, and the mission serves.
    expect((await rig.root.requests.service.view(rig.bob, claim.id)).outcome).toBe('forbidden');
    expect(
      await rig.root.requests.service.decide(rig.ada, claim.id, { resolution: 'reset-period' }),
    ).toMatchObject({ ok: true });
    expect((await rig.read(mission)).result).toBeDefined();
  });

  it('a creator the IdP removed: the mission and its key keep serving, and its accounts’ users reach it', async () => {
    await addBob();
    const mission = await rig.issueFor(rig.bob, [READ]);
    await rig.root.store.users.markRemoved(rig.bob.id);
    expect((await rig.read(mission)).result).toBeDefined();
    expect(await rig.root.missions.service.get(rig.bob, mission.mission.id)).toBeNull();
    expect((await rig.root.missions.service.get(rig.ada, mission.mission.id))?.mission.id).toBe(
      mission.mission.id,
    );
  });

  it('shows each person in the Audit what they reach: the mission to its accounts’ users, not to a former one', async () => {
    await addBob();
    const mission = await rig.issueFor(rig.bob, [READ]);
    await removeBob();

    const actsSeenBy = async (user: typeof rig.ada, isOperator = false) => {
      const { entries } = await rig.root.audit.query.search(
        { kind: 'user', user, isOperator },
        { ...NO_FILTER },
      );
      return entries.flatMap((e) => (e.kind === 'admin' ? [`${e.act}:${e.object.id}`] : [])).sort();
    };
    // The user of the account: what happened to its users, and the mission she reaches.
    expect(await actsSeenBy(rig.ada)).toEqual(
      [
        `account-user-added:${rig.account.id}`,
        `account-user-removed:${rig.account.id}`,
        `mission-issued:${mission.mission.id}`,
      ].sort(),
    );
    // Its creator, no longer a user of its account: the mission is no longer his to read.
    expect(await actsSeenBy(rig.bob)).not.toContain(`mission-issued:${mission.mission.id}`);
    // An operator reads every administrative act (the boot's `administrators-seeded` included).
    expect(await actsSeenBy(rig.operator, true)).toHaveLength(4);
  });

  describe('only a user acts on the users of an account (one level of rights)', () => {
    it('answers "not found" to someone who is no user of it, and lets a user add on', async () => {
      const ops = await rig.actor(rig.operator);
      const service = rig.root.accounts.service;
      await expect(service.addUser(ops, rig.account.id, 'bob@example.com')).rejects.toMatchObject({
        code: 'not-found',
      });
      await addBob();
      await expect(service.removeUser(ops, rig.account.id, rig.bob.id)).rejects.toMatchObject({
        code: 'not-found',
      });
      await service.addUser(await rig.actor(rig.bob), rig.account.id, 'ops@example.com');
      expect(await rig.root.store.accountUsers.isUser(rig.account.id, rig.bob.id)).toBe(true);
      expect(await rig.root.store.accountUsers.isUser(rig.account.id, rig.operator.id)).toBe(true);
      expect(await rig.adminEntries('account-user-removed')).toEqual([]);
    });
  });
});

/** A user edits a mission: a new end, so an open edit writes a version. */
let editDay = 0;
async function editAs(rig: AuthorityRig, user: AuthorityRig['ada'], missionId: string) {
  const { service } = rig.root.missions;
  const view = await service.editView(user, missionId);
  if (!view) throw new Error('expected the edit view');
  editDay += 1;
  const expires = new Date(Date.parse('2099-01-01T00:00:00.000Z') + editDay * 86_400_000);
  return service.edit(user, missionId, {
    draft: { ...view.draft, expires_at: expires.toISOString() },
    revision: view.revision,
  });
}
