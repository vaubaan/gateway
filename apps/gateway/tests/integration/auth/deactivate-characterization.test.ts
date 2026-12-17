/**
 * Characterization of today's behaviour: `UserAdminService.deactivate` and what it leaves
 * behind, read from the store after the call. It pins what deactivate-user.test.ts and
 * missions-on-account.test.ts do not: accounts owned through a group, shares to and from
 * the deactivated user, the tokens of missions they created or joined, the named
 * validators, and the fact that nothing they hold blocks the deactivation.
 *
 * These assertions describe the code as it is, not the target. The refactor lots are
 * expected to change some of them on purpose:
 *
 *   - lot 2 (who owns accounts): `accounts.owner_*` and `shares` give way to
 *     `account_users`; the stored `unowned` status disappears, and with it the `unowned`
 *     count of the deactivation and every `status: 'unowned'` read below. D10: an account
 *     left without users is listed for the administrator, and deactivating never blocks —
 *     the last test must keep passing in spirit;
 *   - lot 3 (mission access): `mission_members` disappears (the "stays a member" reads),
 *     and a token survives its author's deactivation (the "refused at the door" reads on
 *     the deactivated user's own mission).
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
  const shareTo = async (email: string) =>
    rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
      target: { kind: 'user', email },
    });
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
  const otherDepotAccount = (owner: { kind: 'user' | 'group'; id: string }, name: string) =>
    rig.root.store.accounts.create({
      service: DEPOT,
      owner,
      displayName: name,
      credential: null,
    });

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

  it('turns the account its only owner held into `unowned`, which keeps serving the missions others hold on it through a share', async () => {
    // Bob owns the Depot account; he shared it to Ada, who works on it.
    await rig.root.store.accounts.transferOwner(rig.account.id, { kind: 'user', id: rig.bob.id });
    await rig.root.store.shares.create({
      accountId: rig.account.id,
      target: { kind: 'user', id: rig.ada.id },
      createdByUserId: rig.bob.id,
    });
    const adas = await rig.issueFor(rig.ada, [READ], 'Ada reads Bob’s depot');
    expect(await doorSays(adas)).toBe('ok');

    const done = await deactivateBob();

    expect(done.unowned).toBe(1);
    expect(await accountStatus(rig.account.id)).toBe('unowned');
    // The share Bob gave stands, and Ada's mission still serves (lot 2: account_users).
    const shares = await rig.root.store.shares.listForAccount(rig.account.id);
    expect(shares.map((s) => s.status)).toEqual(['active']);
    expect(await rig.statusOf(adas)).toBe('active');
    expect(await doorSays(adas)).toBe('ok');
  });

  it('turns a group-owned account `unowned` only when the group empties — and sweeps every ownerless account of the instance into its count', async () => {
    const solo = (await rig.root.store.groups.createLocal('solo'))!;
    await rig.root.store.groups.addMember(solo.id, rig.bob.id);
    const pair = (await rig.root.store.groups.createLocal('pair'))!;
    await rig.root.store.groups.addMember(pair.id, rig.bob.id);
    await rig.root.store.groups.addMember(pair.id, carol.id);
    // A group with no member at all: its account was created `active` and nobody swept it yet.
    const empty = (await rig.root.store.groups.createLocal('empty'))!;
    const bySolo = await otherDepotAccount({ kind: 'group', id: solo.id }, 'solo depot');
    const byPair = await otherDepotAccount({ kind: 'group', id: pair.id }, 'pair depot');
    const byEmpty = await otherDepotAccount({ kind: 'group', id: empty.id }, 'empty depot');
    expect(await accountStatus(byEmpty.id)).toBe('active');

    const done = await deactivateBob();

    expect([...done.groupsLeft].sort()).toEqual(['pair', 'solo']);
    expect(await accountStatus(bySolo.id)).toBe('unowned');
    expect(await accountStatus(byPair.id)).toBe('active');
    // The sweep is instance-wide: the account of the empty group, which owes nothing to
    // Bob, is marked too and counted in Bob's `unowned` (lot 2: the count disappears).
    expect(await accountStatus(byEmpty.id)).toBe('unowned');
    expect(done.unowned).toBe(2);
    expect(await accountStatus(rig.account.id)).toBe('active');
  });

  it('leaves an active share to the deactivated user active in the store; his mission on it reads orphaned and its key is refused at the door, still `active` in the store', async () => {
    const { share } = await shareTo(rig.bob.email);
    const bobs = await rig.issueFor(rig.bob, [READ], 'Bob reads');
    const named = await rig.root.missions.team.createNamedToken(rig.bob, bobs.mission.id, 'ci');
    if (!named.ok) throw new Error(`named token refused: ${JSON.stringify(named)}`);
    const namedKey: IssuedMission = { ...bobs, token: named.token.secret };
    expect(await doorSays(namedKey)).toBe('ok');

    const done = await deactivateBob();

    expect(done).toMatchObject({ orphaned: 1, unowned: 0, memberTokensRevoked: 0 });
    expect(
      (await rig.root.store.shares.get({ shareId: share.id, accountId: rig.account.id }))?.status,
    ).toBe('active');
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

  it('keeps the account_validators row naming the deactivated user; the account falls back to every owner', async () => {
    await shareTo(rig.bob.email);
    const set = await rig.root.authority.validators.setValidators(rig.ada, rig.account, [
      rig.bob.id,
    ]);
    expect(set.ok).toBe(true);
    expect(await rig.root.authority.validators.validatorsOf(rig.account)).toEqual([rig.bob.id]);

    await deactivateBob();

    expect(await rig.root.store.accountValidators.namedOf(rig.account.id)).toEqual([rig.bob.id]);
    const account = (await rig.root.store.accounts.getById(rig.account.id))!;
    expect(await rig.root.authority.validators.viewOf(account)).toEqual({
      owners: [rig.ada.id],
      validators: [rig.ada.id],
      named: false,
    });
    // Nothing about the validators was audited by the deactivation.
    expect(await rig.adminEntries('account-validators-set')).toHaveLength(1);
  });

  it('is never blocked by what the user still holds: sole owner of an account in use, sole named validator, sole member of an owning group, creator, member', async () => {
    // D10 (lot 2): deactivation never blocks; the account left without users is listed
    // for the administrator.
    await rig.root.store.accounts.transferOwner(rig.account.id, { kind: 'user', id: rig.bob.id });
    await rig.root.store.shares.create({
      accountId: rig.account.id,
      target: { kind: 'user', id: rig.ada.id },
      createdByUserId: rig.bob.id,
    });
    await rig.root.authority.validators.setValidators(rig.bob, rig.account, [rig.bob.id]);
    const solo = (await rig.root.store.groups.createLocal('solo'))!;
    await rig.root.store.groups.addMember(solo.id, rig.bob.id);
    const bySolo = await otherDepotAccount({ kind: 'group', id: solo.id }, 'solo depot');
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
      unowned: 2,
    });
    expect(
      (await rig.root.accounts.service.listOwnerless()).map((v) => v.account.id).sort(),
    ).toEqual([rig.account.id, bySolo.id].sort());
    expect(await rig.statusOf(bobs)).toBe('orphaned');
    expect(await rig.statusOf(adas)).toBe('active');
  });
});
