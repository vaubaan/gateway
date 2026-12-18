/**
 * "Missions I cannot reach" (spec §4.2 "Missions", §2.2): a user of at least one account of a
 * mission, but not of all, does not reach it. The Missions page lists it greyed, after the
 * missions they reach, with the accounts they miss; the mission itself reads "not found" to
 * them, and nothing on it is theirs to change.
 *
 * Real composition root on the `:memory:` store, two services: the Depot fixture (Ada's
 * account, Bob added as a user) and Acme (`fakePlugin`, Ada's only).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fakePlugin } from '../../support/compose/testing';
import { serializeSecret } from '../../../src/server/accounts';
import { executionInstance, line, type ExecutionInstance } from '../../support/execution/testing';
import type { AccountRecord, UserRecord } from '../../../src/server/store/types';
import { withServiceLabels } from '../../support/store/testing.ts';
import { heldBy, rightsOfLines } from '../../support/store/labels';

const DEPOT_READ = 'depot.read';
const ACME_READ = 'acme.read-things';

describe('missions I cannot reach', () => {
  let instance: ExecutionInstance;
  let acme: AccountRecord;
  let bob: UserRecord;
  let cy: UserRecord;

  beforeEach(async () => {
    instance = await executionInstance({ plugins: [fakePlugin()] });
    const { root, ada } = instance;
    acme = await root.store.accounts.create({
      service: 'acme',
      firstUserId: ada.id,
      displayName: 'Acme main',
      credential: serializeSecret({ kind: 'api-key', fields: { api_key: 'k' }, metadata: {} }),
    });
    await withServiceLabels(root.store, acme.id);
    await root.store.accounts.syncDiscoveredResources(acme.id, [
      { ref: 'main', displayName: 'main', serviceLabel: 'prod' },
    ]);
    const user = (name: string) =>
      root.store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: `idp|${name}`,
        email: `${name}@example.com`,
        displayName: name,
      });
    bob = await user('bob');
    cy = await user('cy');
    await root.store.accountUsers.add(instance.account.id, bob.id);
  });
  afterEach(async () => {
    await instance.close();
  });

  /** A mission of Ada's on both accounts, and one on Depot only. */
  async function issue() {
    const { service } = instance.root.missions;
    const both = await service.issue(instance.ada, {
      name: 'Both',
      accounts: [
        heldBy(instance.root.store, instance.account.id, 'all', rightsOfLines([line(DEPOT_READ)])),
        heldBy(instance.root.store, acme.id, 'all', rightsOfLines([line(ACME_READ)])),
      ],
      expires_at: null,
    });
    const depotOnly = await service.issue(instance.ada, {
      name: 'Depot only',
      accounts: [
        heldBy(instance.root.store, instance.account.id, 'all', rightsOfLines([line(DEPOT_READ)])),
      ],
      expires_at: null,
    });
    if (!both.ok || !depotOnly.ok) throw new Error('issue refused');
    return { both: both.mission, depotOnly: depotOnly.mission };
  }

  it('lists, for a user of some of its accounts, the mission with the accounts they miss', async () => {
    const { both, depotOnly } = await issue();
    const { service } = instance.root.missions;

    // Bob reaches the Depot-only mission; the other one he cannot reach, for want of Acme.
    expect((await service.list(bob)).map((m) => m.mission.id)).toEqual([depotOnly.id]);
    expect(await service.unreached(bob)).toEqual([
      {
        id: both.id,
        name: 'Both',
        state: 'active',
        missed: [{ id: acme.id, display_name: 'Acme main', service_label: 'Acme' }],
        created_at: both.createdAt,
      },
    ]);
    // Nothing on it is his: "not found" for its page, its edit, its keys and its stop.
    expect(await service.get(bob, both.id)).toBeNull();
    expect(await service.editView(bob, both.id)).toBeNull();
    expect(await service.revoke(bob, both.id)).toEqual({ ok: false, reason: 'not-found' });
    expect(await service.rotate(bob, both.id)).toMatchObject({ ok: false, reason: 'not-found' });

    // Ada reaches both and misses nothing.
    expect((await service.list(instance.ada)).map((m) => m.mission.id).sort()).toEqual(
      [both.id, depotOnly.id].sort(),
    );
    expect(await service.unreached(instance.ada)).toEqual([]);
  });

  it('lists nothing to a user of none of its accounts, nor to an inactive one', async () => {
    await issue();
    const { service } = instance.root.missions;
    expect(await service.unreached(cy)).toEqual([]);
    expect(await service.list(cy)).toEqual([]);

    await instance.root.store.users.markRemoved(bob.id);
    expect(await service.unreached(bob)).toEqual([]);
    expect(await service.list(bob)).toEqual([]);
  });

  it('follows the users of the accounts at every read: added to the missing one, the mission is reached', async () => {
    const { both } = await issue();
    const { service } = instance.root.missions;
    await instance.root.store.accountUsers.add(acme.id, bob.id);
    expect(await service.unreached(bob)).toEqual([]);
    expect((await service.get(bob, both.id))?.mission.id).toBe(both.id);

    await instance.root.store.accountUsers.remove(instance.account.id, bob.id);
    expect((await service.unreached(bob)).map((m) => [m.id, m.missed.map((a) => a.id)])).toEqual([
      [both.id, [instance.account.id]],
    ]);
  });
});
