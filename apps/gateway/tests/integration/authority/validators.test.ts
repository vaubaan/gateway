/**
 * Who answers an account's requests (spec §3.6 "Validators"; intent "Choose who answers the
 * requests on my account"), over the real store and authority:
 *
 *   - by default every user: Ada who connected the account, Bob and Carol whom she added;
 *     Dan, who holds nothing on it, never;
 *   - the users name some of them: the others stop answering, and keep their authority;
 *   - a named validator who loses the account drops out; with none of the named left, every
 *     user answers again;
 *   - only a user names validators, only users can be named, and never nobody.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, type AuthorityRig } from './support';

describe('the validators of an account', () => {
  let rig: AuthorityRig;
  let carol: UserRecord;
  let dan: UserRecord;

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
    const ada = await rig.actor(rig.ada);
    await rig.root.accounts.service.addUser(ada, rig.account.id, 'bob@example.com');
    await rig.root.accounts.service.addUser(ada, rig.account.id, 'carol@example.com');
  });
  afterEach(async () => {
    await rig.close();
  });

  it('are every user by default: the one who connected it and the ones added', async () => {
    const users = [rig.ada.id, rig.bob.id, carol.id].sort();
    expect(await validators().viewOf(rig.account)).toEqual({
      users,
      validators: users,
      named: false,
    });
    for (const user of [rig.ada, rig.bob, carol]) {
      expect(await validators().isValidator(user, rig.account)).toBe(true);
    }
    expect(await validators().isValidator(dan, rig.account)).toBe(false);
    expect(await validators().accountsAnsweredBy(carol)).toEqual([rig.account.id]);
    expect(await validators().accountsAnsweredBy(dan)).toEqual([]);
  });

  it('are the named users once named: the others stop answering and keep their authority', async () => {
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
    // Ada is still a user of the account: only answering the requests left her.
    expect((await rig.root.authority.service.authorityOf(rig.ada, rig.account)).basis).toBe('user');
    // Every user again.
    expect(await validators().setValidators(rig.ada, rig.account, null)).toEqual({
      ok: true,
      before: [carol.id],
      after: null,
    });
    expect(await validators().isValidator(rig.ada, rig.account)).toBe(true);
  });

  it('drop a named validator who loses the account; with none of the named left, every user answers', async () => {
    await validators().setValidators(rig.ada, rig.account, [rig.bob.id, carol.id]);
    const ada = await rig.actor(rig.ada);
    await rig.root.accounts.service.removeUser(ada, rig.account.id, rig.bob.id);
    expect(await validators().validatorsOf(rig.account)).toEqual([carol.id]);
    expect(await validators().isValidator(rig.bob, rig.account)).toBe(false);

    // Carol is removed too: none of the named is a user of the account now.
    await rig.root.accounts.service.removeUser(ada, rig.account.id, carol.id);
    expect(await validators().viewOf(rig.account)).toEqual({
      users: [rig.ada.id],
      validators: [rig.ada.id],
      named: false,
    });
    expect(await validators().isValidator(rig.ada, rig.account)).toBe(true);
  });

  it('are named by a user only, among users only, and never as nobody: nothing written otherwise', async () => {
    expect(await validators().setValidators(dan, rig.account, [rig.ada.id])).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    const stranger = await validators().setValidators(rig.ada, rig.account, [dan.id]);
    if (stranger.ok) throw new Error('a stranger was named a validator');
    expect(stranger.reason).toBe('invalid');
    expect(stranger.message).toContain('always a user');
    expect(await validators().setValidators(rig.ada, rig.account, [])).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await rig.root.store.accountValidators.namedOf(rig.account.id)).toEqual([]);
  });
});
