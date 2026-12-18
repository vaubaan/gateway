/**
 * The rules a page shows a control on are the rules the service refuses on
 * (handbook web-app, Invariants, "Everything that decides is under `src/server/`"). Each
 * rule is stated once, next to the act it guards, and the page reads it from
 * the view it already loads. These tests tie the two ends: what the reader
 * says and what the act then answers, on the same state.
 *
 *   - a revoked or Vaubaan account takes no user added and no reconnection
 *       `userActRefusal` → the account page
 *   - the last active user is neither removed nor lets themselves leave
 *       `AccountView.users` → the account page's "last user" hint
 *   - a revoked mission is not edited
 *       `editBlockedBy` → `MissionEditView.blocked`
 *   - an administrator gives a user only to an account left without one
 *       `AccountService.listWithoutUser` → the administration page
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { userActRefusal } from '../../../src/server/accounts';
import { editBlockedBy } from '../../../src/server/missions/edit-blocked';
import { MISSION_STATUSES } from '../../../src/server/store/repositories/enums';
import type { AccountRecord } from '../../../src/server/store/types';
import { authorityRig, READ, type AuthorityRig } from './support';

type AccountStatus = AccountRecord['status'];

/** Keyed by status: a new account status fails to compile until it is listed here. */
const EVERY_ACCOUNT_STATUS: Readonly<Record<AccountStatus, true>> = {
  active: true,
  expired: true,
  revoked: true,
};
const ACCOUNT_STATUSES = Object.keys(EVERY_ACCOUNT_STATUS) as AccountStatus[];

describe('the predicates, on every status', () => {
  it('an account takes no user added and no reconnection once revoked, and only then', () => {
    const refused = Object.fromEntries(
      ACCOUNT_STATUSES.map((status) => [status, userActRefusal({ status, metadata: null })]),
    );
    expect(refused).toEqual({ active: null, expired: null, revoked: 'account-revoked' });
  });

  it('a host account (the Vaubaan account) takes no other user while it serves: it is its person’s own', () => {
    const host = { credential_kind: 'host' };
    expect(userActRefusal({ status: 'active', metadata: host })).toBe('account-personal');
    // Revoked is final first.
    expect(userActRefusal({ status: 'revoked', metadata: host })).toBe('account-revoked');
  });

  it('the gates of a mission are not edited once it is revoked, and only then', () => {
    const blocked = Object.fromEntries(
      MISSION_STATUSES.map((status) => [status, editBlockedBy({ status })]),
    );
    expect(blocked).toEqual({
      active: null,
      // An expired mission serves again once a user who reaches it extends the expiry (a
      // claim's `extend-expiry`): its gates stay theirs to set meanwhile.
      expired: null,
      revoked: 'revoked',
    });
  });
});

describe('what the page reads is what the act answers', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
  });
  afterEach(async () => {
    await rig.close();
  });

  const ada = () => rig.actor(rig.ada);
  const account = async () => (await rig.root.store.accounts.getById(rig.account.id))!;
  const addBob = async () =>
    rig.root.accounts.service.addUser(await ada(), rig.account.id, 'bob@example.com');
  const removeBob = async () =>
    rig.root.accounts.service.removeUser(await ada(), rig.account.id, rig.bob.id);

  it('an active account: a user is added; a revoked one: the page names the refusal the act answers', async () => {
    expect(userActRefusal(await account())).toBeNull();
    await expect(addBob()).resolves.toBeDefined();
    await rig.root.accounts.service.revoke(await ada(), rig.account.id);
    const refusal = userActRefusal(await account());
    expect(refusal).toBe('account-revoked');
    await expect(
      rig.root.accounts.service.addUser(await ada(), rig.account.id, 'ops@example.com'),
    ).rejects.toMatchObject({ code: refusal });
  });

  it('the last active user, as the page counts them, is the one the act refuses to remove', async () => {
    const lastUser = async () =>
      (await rig.root.accounts.service.usersOf(await account())).filter((u) => u.active).length <=
      1;
    expect(await lastUser()).toBe(true);
    await expect(
      rig.root.accounts.service.leave(await ada(), rig.account.id),
    ).rejects.toMatchObject({ code: 'last-user' });

    // Bob added, then deactivated: he is listed, yet Ada is the last active user again.
    await addBob();
    expect(await lastUser()).toBe(false);
    await rig.root.users.service.deactivate(
      { actorId: rig.operator.id, userId: rig.operator.id },
      rig.bob.id,
    );
    expect(await lastUser()).toBe(true);
    await expect(
      rig.root.accounts.service.leave(await ada(), rig.account.id),
    ).rejects.toMatchObject({ code: 'last-user' });
  });

  it('the accounts listed without user are the ones the administrator may give a user to', async () => {
    const { accounts } = rig.root;
    expect(await accounts.service.listWithoutUser()).toEqual([]);
    await expect(
      accounts.service.giveUser(rig.operator.id, rig.account.id, 'bob@example.com'),
    ).rejects.toMatchObject({ code: 'not-without-user' });

    await rig.root.users.service.deactivate(
      { actorId: rig.operator.id, userId: rig.operator.id },
      rig.ada.id,
    );
    expect((await accounts.service.listWithoutUser()).map((v) => v.account.id)).toEqual([
      rig.account.id,
    ]);
    await expect(
      accounts.service.giveUser(rig.operator.id, rig.account.id, 'bob@example.com'),
    ).resolves.toBeDefined();
    expect(await accounts.service.listWithoutUser()).toEqual([]);
  });

  it('the edit view’s blocked follows edit: off while it serves, out of reach once its editor leaves, on for good once revoked', async () => {
    const { missions } = rig.root;
    await addBob();
    const issued = await rig.issueFor(rig.bob, [READ]);
    const blocked = async () =>
      (await missions.service.editView(rig.bob, issued.mission.id))?.blocked;
    // An edit giving the mission a new end: something moves, so an open edit writes.
    let day = 0;
    const edit = async () => {
      const view = await missions.service.editView(rig.bob, issued.mission.id);
      day += 1;
      const expires = new Date(Date.parse('2099-01-01T00:00:00.000Z') + day * 86_400_000);
      return missions.service.edit(rig.bob, issued.mission.id, {
        draft: { ...view!.draft, expires_at: expires.toISOString() },
        revision: view!.revision,
      });
    };

    expect(await blocked()).toBeNull();
    expect(await edit()).toMatchObject({ ok: true });

    // Bob leaves the account: no edit view for him (he no longer reaches the mission), and
    // nothing blocks it for Ada, who does.
    await removeBob();
    expect(await missions.service.editView(rig.bob, issued.mission.id)).toBeNull();
    expect((await missions.service.editView(rig.ada, issued.mission.id))?.blocked).toBeNull();

    await addBob();
    expect(await blocked()).toBeNull();
    expect(await edit()).toMatchObject({ ok: true });

    await missions.service.revoke(rig.bob, issued.mission.id);
    expect(await blocked()).toBe('revoked');
    expect(await edit()).toEqual({ ok: false, reason: 'inactive', state: 'revoked' });
  });
});
