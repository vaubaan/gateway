/**
 * The users of an account are equals (spec §2.2; ADR the-ideal-model-is-the-reference-target):
 * one added later opens the account page and its rules, refreshes it, names its resources,
 * renames it, changes its settings, checks it from a mission, adds a user, reconnects and
 * disconnects it, as its first user does. A stranger reads "not found" everywhere, nothing
 * changed.
 *
 * The Depot rig: Ada connected the account and added Bob; Dan is no user of it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Actor } from '../../../src/server/accounts';
import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, READ, type AuthorityRig } from '../authority/support';

describe('every user of an account, on its screens', () => {
  let rig: AuthorityRig;
  let bob: Actor;
  let dan: Actor;
  let danUser: UserRecord;

  beforeEach(async () => {
    rig = await authorityRig();
    await rig.root.accounts.service.addUser(
      await rig.actor(rig.ada),
      rig.account.id,
      'bob@example.com',
    );
    bob = await rig.actor(rig.bob);
    danUser = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|dan',
      email: 'dan@example.com',
    });
    dan = await rig.actor(danUser);
  });
  afterEach(async () => {
    await rig.close();
  });

  const service = () => rig.root.accounts.service;
  const notFound = { code: 'not-found' };

  it('opens the account page and reaches its rules from it; a stranger reads "not found"', async () => {
    const detail = await service().get(bob, rig.account.id);
    expect(detail.account.id).toBe(rig.account.id);
    // The page's "Rules and labels" leads to the sorting, which every user reads.
    expect(await rig.root.accounts.sorting.view(bob, rig.account.id)).toMatchObject({ ok: true });
    await expect(service().get(dan, rig.account.id)).rejects.toMatchObject(notFound);
  });

  it('refreshes it, names a resource, renames it, reaches its settings, and checks it from a mission', async () => {
    expect(await service().discover(bob, rig.account.id)).toMatchObject({ ok: true });
    const [resource] = await rig.root.store.accounts.listResources(rig.account.id);
    expect(
      await service().updateResource(bob, rig.account.id, resource!.id, { displayName: 'Named' }),
    ).toMatchObject({ displayName: 'Named' });
    expect(await service().rename(bob, rig.account.id, 'Depot by Bob')).toMatchObject({
      displayName: 'Depot by Bob',
    });
    // Depot declares no setting: past the user check, the input is what is refused.
    await expect(service().setSettings(bob, rig.account.id, {})).rejects.toMatchObject({
      code: 'invalid-input',
    });
    const mission = await rig.issueFor(rig.ada, [READ]);
    expect(await service().checkForMission(bob, mission.mission.id, rig.account.id)).toMatchObject({
      account_id: rig.account.id,
      discovery: { ok: true },
    });

    for (const act of [
      () => service().discover(dan, rig.account.id),
      () => service().updateResource(dan, rig.account.id, resource!.id, { displayName: 'x' }),
      () => service().rename(dan, rig.account.id, 'Depot by Dan'),
      () => service().setSettings(dan, rig.account.id, {}),
      () => service().checkForMission(dan, mission.mission.id, rig.account.id),
    ]) {
      await expect(act()).rejects.toMatchObject(notFound);
    }
  });

  it('adds a user, as the first one does; a stranger cannot', async () => {
    await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|eve',
      email: 'eve@example.com',
    });
    await service().addUser(bob, rig.account.id, 'eve@example.com');
    await expect(service().addUser(dan, rig.account.id, 'dan@example.com')).rejects.toMatchObject(
      notFound,
    );
    expect((await service().usersOf(rig.account)).map((u) => u.email)).toEqual([
      'ada@example.com',
      'bob@example.com',
      'eve@example.com',
    ]);
  });

  it('a stranger cannot disconnect or reconnect it: "not found", nothing changed', async () => {
    const before = await rig.root.store.accounts.getById(rig.account.id);
    await expect(service().revoke(dan, rig.account.id)).rejects.toMatchObject(notFound);
    await expect(
      service().start(dan, rig.account.service, { reconnectId: rig.account.id }),
    ).rejects.toMatchObject(notFound);
    expect(await rig.root.store.accounts.getById(rig.account.id)).toEqual(before);
  });

  it('reconnects and disconnects it, as the first one does', async () => {
    await expect(
      service().start(bob, rig.account.service, { reconnectId: rig.account.id }),
    ).resolves.toBeTruthy();
    await service().revoke(bob, rig.account.id);
    expect((await rig.root.store.accounts.getById(rig.account.id))?.status).toBe('revoked');
  });
});
