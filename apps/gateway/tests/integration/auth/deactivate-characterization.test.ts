/**
 * Characterization of `UserAdminService.deactivate` and what it leaves behind, read from the
 * store after the call. It pins what deactivate-user.test.ts and missions-on-account.test.ts
 * do not: the accounts the user used, alone or with others, their groups, the tokens of
 * missions they created or joined, the named validators, and the fact that nothing they
 * hold blocks the deactivation.
 *
 * Lot 2 (account users) is in: a deactivated user keeps their row on each account and
 * counts as no user; an account left with no active user is "without user", derived, and
 * listed for the administrator (D10: deactivating never blocks). Lot 3 (mission access) is
 * expected to change on purpose: `mission_members` disappears (the "stays a member" reads),
 * and a token survives its author's deactivation (the "refused at the door" reads on the
 * deactivated user's own mission).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEPOT, type IssuedMission } from '../../support/execution/testing';
import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, READ, type AuthorityRig } from '../authority/support';

describe('deactivating a user, as it behaves today', () => {
  let rig: AuthorityRig;
  let carol: UserRecord;

  const operator = () => ({ actorId: rig.operator.id, userId: rig.operator.id });
  const deactivateBob = () => rig.root.users.service.deactivate(operator(), rig.bob.id);
  const addUser = async (email: string) =>
    rig.root.accounts.service.addUser(await rig.actor(rig.ada), rig.account.id, email);
  const accountStatus = async (id: string) => (await rig.root.store.accounts.getById(id))?.status;
  const tokenStatus = async (missionId: string, prefix: string) =>
    (await rig.root.store.missions.listTokens(missionId)).find((t) => t.prefix === prefix)?.status;
  /** The code of the door's refusal, or `ok` when the call went through. */
  const doorSays = async (mission: IssuedMission) => {
    const { status, body } = await rig.rpc(mission.token, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: `${DEPOT}__read_item`, arguments: { space: 'scratch' } },
    });
    if (status !== 200) return `http-${status}`;
    return (body.error?.data?.code as string | undefined) ?? (body.result ? 'ok' : 'no-result');
  };
  const otherDepotAccount = (firstUserId: string, name: string) =>
    rig.root.store.accounts.create({
      service: DEPOT,
      firstUserId,
      displayName: name,
      credential: null,
    });
  const usersOf = async (accountId: string) =>
    (await rig.root.store.accountUsers.usersOf(accountId)).map((u) => [u.userId, u.active]);

  beforeEach(async () => {
    rig = await authorityRig();
    carol = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|carol',
      email: 'carol@example.com',
      displayName: 'Carol',
    });
  });
  afterEach(async () => {
    await rig.close();
  });

  it('leaves an account Bob used alone without user: still active, his row kept, listed for the administrator', async () => {
    const bobs = await otherDepotAccount(rig.bob.id, 'bob depot');

    const done = await deactivateBob();

    expect(done.withoutUser).toBe(1);
    expect(await accountStatus(bobs.id)).toBe('active');
    expect(await usersOf(bobs.id)).toEqual([[rig.bob.id, false]]);
    expect((await rig.root.accounts.service.listWithoutUser()).map((v) => v.account.id)).toEqual([
      bobs.id,
    ]);
  });

  it('leaves an account Bob used with Ada to Ada: her missions on it go on serving', async () => {
    await addUser(rig.bob.email);
    const adas = await rig.issueFor(rig.ada, [READ], 'Ada reads');
    expect(await doorSays(adas)).toBe('ok');

    const done = await deactivateBob();

    expect(done.withoutUser).toBe(0);
    expect(await usersOf(rig.account.id)).toEqual([
      [rig.ada.id, true],
      [rig.bob.id, false],
    ]);
    expect(await rig.statusOf(adas)).toBe('active');
    expect(await doorSays(adas)).toBe('ok');
  });

  it('removes him from his groups, which held no account: no other account is counted', async () => {
    const solo = (await rig.root.store.groups.createLocal('solo'))!;
    await rig.root.store.groups.addMember(solo.id, rig.bob.id);
    const pair = (await rig.root.store.groups.createLocal('pair'))!;
    await rig.root.store.groups.addMember(pair.id, rig.bob.id);
    await rig.root.store.groups.addMember(pair.id, carol.id);
    // An account left without user before, which owes nothing to Bob.
    const carols = await otherDepotAccount(carol.id, 'carol depot');
    await rig.root.store.users.markRemoved(carol.id);

    const done = await deactivateBob();

    expect([...done.groupsLeft].sort()).toEqual(['pair', 'solo']);
    expect(done.withoutUser).toBe(0);
    expect((await rig.root.accounts.service.listWithoutUser()).map((v) => v.account.id)).toEqual([
      carols.id,
    ]);
    expect(await accountStatus(rig.account.id)).toBe('active');
  });

  it('keeps the deactivated user among the users; his mission on the account reads orphaned and its key is refused at the door, still `active` in the store', async () => {
    await addUser(rig.bob.email);
    const bobs = await rig.issueFor(rig.bob, [READ], 'Bob reads');
    const named = await rig.root.missions.team.createNamedToken(rig.bob, bobs.mission.id, 'ci');
    if (!named.ok) throw new Error(`named token refused: ${JSON.stringify(named)}`);
    const namedKey: IssuedMission = { ...bobs, token: named.token.secret };
    expect(await doorSays(namedKey)).toBe('ok');

    const done = await deactivateBob();

    expect(done).toMatchObject({ orphaned: 1, withoutUser: 0, memberTokensRevoked: 0 });
    expect(await usersOf(rig.account.id)).toEqual([
      [rig.ada.id, true],
      [rig.bob.id, false],
    ]);
    expect(await accountStatus(rig.account.id)).toBe('active');
    // The mission: stored `active`, derived `orphaned` for want of its creator.
    expect(await rig.storedStatusOf(bobs)).toBe('active');
    expect(await rig.statusOf(bobs)).toBe('orphaned');
    expect(await rig.root.missions.service.onAccount(rig.ada, rig.account.id)).toMatchObject([
      { id: bobs.mission.id, state: 'orphaned', orphan_cause: 'creator-removed' },
    ]);
    // Both keys of Bob's own mission are refused, and neither is revoked in the store
    // (lot 3: a token survives its author's deactivation).
    expect(await doorSays(bobs)).toBe('mission-inactive');
    expect(await doorSays(namedKey)).toBe('mission-inactive');
    expect(await tokenStatus(bobs.mission.id, bobs.prefix)).toBe('active');
    expect(await tokenStatus(bobs.mission.id, named.token.prefix)).toBe('active');
  });

  it('revokes the member key Bob holds on Ada’s mission and keeps him a member; Ada’s own keys go on serving', async () => {
    const adas = await rig.issueFor(rig.ada, [READ], 'Ada reads');
    const named = await rig.root.missions.team.createNamedToken(rig.ada, adas.mission.id, 'ci');
    if (!named.ok) throw new Error('named token refused');
    const added = await rig.root.missions.team.addMember(rig.ada, adas.mission.id, {
      email: rig.bob.email,
    });
    if (!added.ok) throw new Error('add refused');
    const generated = await rig.root.missions.team.generateToken(rig.bob, adas.mission.id);
    if (!generated.ok) throw new Error('generate refused');
    const bobKey: IssuedMission = { ...adas, token: generated.token.secret };
    expect(await doorSays(bobKey)).toBe('ok');

    const done = await deactivateBob();

    expect(done).toMatchObject({ memberTokensRevoked: 1, orphaned: 0 });
    expect(await tokenStatus(adas.mission.id, generated.token.prefix)).toBe('revoked');
    // A revoked key is unknown to the door: 401, like any key it never issued.
    expect(await doorSays(bobKey)).toBe('http-401');
    // The membership row stays (lot 3: mission_members disappears).
    const members = await rig.root.store.missions.listMembers(adas.mission.id);
    expect(members.map((m) => [m.userId, m.removedAt])).toEqual([[rig.bob.id, null]]);
    // Ada's mission and both of her keys are untouched.
    expect(await rig.statusOf(adas)).toBe('active');
    expect(await doorSays(adas)).toBe('ok');
    expect(await doorSays({ ...adas, token: named.token.secret })).toBe('ok');
    expect(await tokenStatus(adas.mission.id, named.token.prefix)).toBe('active');
  });

  it('keeps the account_validators row naming the deactivated user; the account falls back to every user', async () => {
    await addUser(rig.bob.email);
    const set = await rig.root.authority.validators.setValidators(rig.ada, rig.account, [
      rig.bob.id,
    ]);
    expect(set.ok).toBe(true);
    expect(await rig.root.authority.validators.validatorsOf(rig.account)).toEqual([rig.bob.id]);

    await deactivateBob();

    expect(await rig.root.store.accountValidators.namedOf(rig.account.id)).toEqual([rig.bob.id]);
    const account = (await rig.root.store.accounts.getById(rig.account.id))!;
    expect(await rig.root.authority.validators.viewOf(account)).toEqual({
      users: [rig.ada.id],
      validators: [rig.ada.id],
      named: false,
    });
    // Nothing about the validators was audited by the deactivation.
    expect(await rig.adminEntries('account-validators-set')).toHaveLength(1);
  });

  it('is never blocked by what the user still holds: last user of an account in use, sole named validator, sole member of a group, creator, member', async () => {
    // D10: deactivation never blocks; the account left without user is listed for the
    // administrator.
    const bobsDepot = await otherDepotAccount(rig.bob.id, 'bob depot');
    await rig.root.authority.validators.setValidators(rig.bob, bobsDepot, [rig.bob.id]);
    const solo = (await rig.root.store.groups.createLocal('solo'))!;
    await rig.root.store.groups.addMember(solo.id, rig.bob.id);
    await addUser(rig.bob.email);
    const adas = await rig.issueFor(rig.ada, [READ], 'Ada reads');
    const bobs = await rig.issueFor(rig.bob, [READ], 'Bob reads');
    await rig.root.missions.team.addMember(rig.ada, adas.mission.id, { email: rig.bob.email });
    await rig.root.missions.team.generateToken(rig.bob, adas.mission.id);

    const done = await deactivateBob();

    expect(done).toMatchObject({
      user: { status: 'removed' },
      groupsLeft: ['solo'],
      memberTokensRevoked: 1,
      orphaned: 1,
      withoutUser: 1,
    });
    expect((await rig.root.accounts.service.listWithoutUser()).map((v) => v.account.id)).toEqual([
      bobsDepot.id,
    ]);
    expect(await rig.statusOf(bobs)).toBe('orphaned');
    expect(await rig.statusOf(adas)).toBe('active');
  });
});
