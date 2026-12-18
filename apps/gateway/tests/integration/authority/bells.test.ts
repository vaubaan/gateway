/**
 * The bells of an account (spec §2.3; intent "Choose which accounts ring my bell"; ADR
 * a-bell-per-account-and-user-rings-any-user-answers), over the real store and authority:
 *
 *   - every user answers the account's requests, rung or not; Dan, who uses nothing of it, never;
 *   - a user's bell is lit when added; the requests ring the users whose bell is lit;
 *   - a user lights anyone's bell, turns off only their own, never the last one lit;
 *   - when the only lit bell's user leaves or is removed, every remaining user's is lit.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, type AuthorityRig } from './support';

describe('the bells of an account', () => {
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
  const bells = () => rig.root.authority.bells;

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

  it('every user answers and is rung by default; someone who uses nothing of the account, never', async () => {
    const users = [rig.ada.id, rig.bob.id, carol.id].sort();
    expect(await bells().rungOf(rig.account)).toEqual(users);
    for (const user of [rig.ada, rig.bob, carol]) {
      expect(await bells().isUser(user, rig.account)).toBe(true);
    }
    expect(await bells().isUser(dan, rig.account)).toBe(false);
    expect(await bells().accountIdsOf(carol)).toEqual([rig.account.id]);
    expect(await bells().accountIdsOf(dan)).toEqual([]);
  });

  it('a user turns their own bell off: they are no longer rung, and still answer', async () => {
    expect(await bells().setBell(carol, rig.account, carol.id, false)).toEqual({
      ok: true,
      changed: true,
    });
    expect(await bells().rungOf(rig.account)).toEqual([rig.ada.id, rig.bob.id].sort());
    expect(await bells().isUser(carol, rig.account)).toBe(true);
    const [entry] = await rig.adminEntries('account-bell-set');
    expect(entry).toMatchObject({
      user_id: carol.id,
      object: { type: 'account', id: rig.account.id },
      before: { user_id: carol.id, bell: true },
      after: { user_id: carol.id, bell: false },
    });
  });

  it('lights anyone’s bell, turns off only one’s own, never the last one lit; nothing written then', async () => {
    await bells().setBell(rig.ada, rig.account, rig.ada.id, false);
    await bells().setBell(rig.bob, rig.account, rig.bob.id, false);
    expect(await bells().setBell(rig.ada, rig.account, carol.id, false)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await bells().setBell(carol, rig.account, carol.id, false)).toMatchObject({
      ok: false,
      reason: 'last-bell',
    });
    expect(await bells().setBell(dan, rig.account, dan.id, true)).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    expect(await bells().setBell(rig.ada, rig.account, dan.id, true)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await bells().rungOf(rig.account)).toEqual([carol.id]);
    expect(await bells().setBell(carol, rig.account, rig.ada.id, true)).toMatchObject({ ok: true });
    expect(await bells().rungOf(rig.account)).toEqual([rig.ada.id, carol.id].sort());
    expect(await rig.adminEntries('account-bell-set')).toHaveLength(3);
  });

  it('when the only lit bell’s user is removed, every remaining user’s is lit', async () => {
    await bells().setBell(rig.ada, rig.account, rig.ada.id, false);
    await bells().setBell(rig.bob, rig.account, rig.bob.id, false);
    const ada = await rig.actor(rig.ada);
    await rig.root.accounts.service.removeUser(ada, rig.account.id, carol.id);
    expect(await bells().rungOf(rig.account)).toEqual([rig.ada.id, rig.bob.id].sort());
    expect((await bells().bellsOf(rig.account)).every((b) => b.bell)).toBe(true);
  });
});
