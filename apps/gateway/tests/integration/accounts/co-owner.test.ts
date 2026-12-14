/**
 * Who is an owner on the account's screens (supervisor, 2026-12-14). A co-owner through a
 * share is one of the account's owners (`AccountValidators.isOwner`), as for the validators
 * and the sorting: they open the account page and reach its rules from it, refresh it, name
 * its resources, rename it, change its settings and "Check now" on a mission. The account's
 * identity and key stay with its holder (`requireAccountHolder`: the owner, or a member of
 * the owning group): a co-owner cannot disconnect it, transfer it or reconnect it, and reads
 * "not found" there, nothing changed. A stranger reads "not found" everywhere.
 *
 * The Depot rig: Ada owns the account and shares it with Bob; Dan has no access.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Actor } from '../../../src/server/accounts';
import type { UserRecord } from '../../../src/server/store/types';
import { authorityRig, READ, type AuthorityRig } from '../authority/support';

describe('a share co-owner on the account screens', () => {
  let rig: AuthorityRig;
  let bob: Actor;
  let dan: Actor;
  let danUser: UserRecord;

  beforeEach(async () => {
    rig = await authorityRig();
    await rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
      target: { kind: 'user', email: 'bob@example.com' },
    });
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
    // The page's "Rules and labels" leads to the sorting, which a co-owner reads.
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
    // Depot declares no setting: past the owner check, the input is what is refused.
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

  it('stays a holder through a share, never the owner, now that the account page opens for them', async () => {
    // The account page and the sharing read the same `basis`: widening the page kept it.
    expect((await rig.root.shares.service.contextFor(bob, rig.account.id)).basis).toBe('share');
    expect(
      (await rig.root.shares.service.contextFor(await rig.actor(rig.ada), rig.account.id)).basis,
    ).toBe('owner');
  });

  it('shares it on, as its owner does (spec §7.3); a stranger cannot', async () => {
    await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|eve',
      email: 'eve@example.com',
    });
    const onward = await rig.root.shares.service.share(bob, rig.account.id, {
      target: { kind: 'user', email: 'eve@example.com' },
    });
    expect(onward).toMatchObject({ created: true, basis: 'share' });
    await expect(
      rig.root.shares.service.share(dan, rig.account.id, {
        target: { kind: 'user', email: 'dan@example.com' },
      }),
    ).rejects.toMatchObject(notFound);
    const active = (await rig.root.store.shares.listForAccount(rig.account.id)).filter(
      (share) => share.status === 'active',
    );
    expect(active).toHaveLength(2);
  });

  it('cannot disconnect, transfer or reconnect it: "not found", nothing changed', async () => {
    const before = await rig.root.store.accounts.getById(rig.account.id);
    await expect(service().revoke(bob, rig.account.id)).rejects.toMatchObject(notFound);
    await expect(service().transfer(bob, rig.account.id, 'any-group')).rejects.toMatchObject(
      notFound,
    );
    await expect(
      service().start(bob, rig.account.service, { reconnectId: rig.account.id }),
    ).rejects.toMatchObject(notFound);
    expect(await rig.root.store.accounts.getById(rig.account.id)).toEqual(before);
  });
});
