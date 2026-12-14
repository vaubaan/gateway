/**
 * Who answers an account's requests (spec §3.6 "Validators"; intent "Choose who answers the
 * requests on my account"), over the real store and authority:
 *
 *   - by default every owner: Ada who connected the account, Bob through a share to him, and
 *     Carol through a share to her group; Dan, who holds nothing on it, never;
 *   - the owners name some of them: the others stop answering, and keep their authority;
 *   - a named validator who loses the account drops out; with none of the named left, every
 *     owner answers again;
 *   - only an owner names validators, only owners can be named, and never nobody.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, type AuthorityRig } from './support';

describe('the validators of an account', () => {
  let rig: AuthorityRig;
  let carol: UserRecord;
  let dan: UserRecord;
  let bobShareId: string;

  const person = (name: string) =>
    rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: `idp|${name}`,
      email: `${name}@example.com`,
      displayName: name,
    });
  const validators = () => rig.root.authority.validators;

  beforeEach(async () => {
    rig = await authorityRig();
    carol = await person('carol');
    dan = await person('dan');
    const group = await rig.root.store.groups.createLocal('ops');
    if (!group) throw new Error('group not created');
    await rig.root.store.groups.addMember(group.id, carol.id);
    const ada = await rig.actor(rig.ada);
    const toBob = await rig.root.shares.service.share(ada, rig.account.id, {
      target: { kind: 'user', email: 'bob@example.com' },
    });
    bobShareId = toBob.share.id;
    await rig.root.store.shares.create({
      accountId: rig.account.id,
      target: { kind: 'group', id: group.id },
      createdByUserId: rig.ada.id,
    });
  });
  afterEach(async () => {
    await rig.close();
  });

  it('are every owner by default: the one who connected it, a share to a person, a share to a group', async () => {
    const owners = [rig.ada.id, rig.bob.id, carol.id].sort();
    expect(await validators().viewOf(rig.account)).toEqual({
      owners,
      validators: owners,
      named: false,
    });
    for (const user of [rig.ada, rig.bob, carol]) {
      expect(await validators().isValidator(user, rig.account)).toBe(true);
    }
    expect(await validators().isValidator(dan, rig.account)).toBe(false);
    expect(await validators().accountsAnsweredBy(carol)).toEqual([rig.account.id]);
    expect(await validators().accountsAnsweredBy(dan)).toEqual([]);
  });

  it('are the named owners once named: the others stop answering and keep their authority', async () => {
    const set = await validators().setValidators(rig.bob, rig.account, [carol.id]);
    expect(set).toEqual({ ok: true, before: null, after: [carol.id] });
    expect(await validators().validatorsOf(rig.account)).toEqual([carol.id]);
    const [entry] = await rig.adminEntries('account-validators-set');
    expect(entry).toMatchObject({
      user_id: rig.bob.id,
      object: { type: 'account', id: rig.account.id },
      before: { validators: null },
      after: { validators: [carol.id] },
    });
    expect(await validators().isValidator(carol, rig.account)).toBe(true);
    expect(await validators().isValidator(rig.ada, rig.account)).toBe(false);
    expect(await validators().accountsAnsweredBy(rig.ada)).toEqual([]);
    // Ada still owns the account: only answering the requests left her.
    expect((await rig.root.authority.service.authorityOf(rig.ada, rig.account)).basis).toBe(
      'owner',
    );
    // Every owner again.
    expect(await validators().setValidators(rig.ada, rig.account, null)).toEqual({
      ok: true,
      before: [carol.id],
      after: null,
    });
    expect(await validators().isValidator(rig.ada, rig.account)).toBe(true);
  });

  it('drop a named validator who loses the account; with none of the named left, every owner answers', async () => {
    await validators().setValidators(rig.ada, rig.account, [rig.bob.id, carol.id]);
    await rig.root.shares.service.revoke(await rig.actor(rig.ada), bobShareId, rig.account.id);
    expect(await validators().validatorsOf(rig.account)).toEqual([carol.id]);
    expect(await validators().isValidator(rig.bob, rig.account)).toBe(false);

    // Carol leaves the group that held the share: none of the named owns the account now.
    const [group] = await rig.root.store.groups.groupsOf(carol.id);
    await rig.root.store.groups.removeMember(group!.id, carol.id);
    expect(await validators().viewOf(rig.account)).toEqual({
      owners: [rig.ada.id],
      validators: [rig.ada.id],
      named: false,
    });
    expect(await validators().isValidator(rig.ada, rig.account)).toBe(true);
  });

  it('are named by an owner only, among owners only, and never as nobody: nothing written otherwise', async () => {
    expect(await validators().setValidators(dan, rig.account, [rig.ada.id])).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    const stranger = await validators().setValidators(rig.ada, rig.account, [dan.id]);
    if (stranger.ok) throw new Error('a stranger was named a validator');
    expect(stranger.reason).toBe('invalid');
    expect(stranger.message).toContain('always an owner');
    expect(await validators().setValidators(rig.ada, rig.account, [])).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await rig.root.store.accountValidators.namedOf(rig.account.id)).toEqual([]);
  });
});
