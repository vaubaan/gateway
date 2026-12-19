/**
 * The store side of "what a mission creates, it reaches" (ADR
 * created-resources-join-the-mission; migration 0024):
 *
 *   - `AccountsRepo.upsertDiscoveredResources` inserts a created ref or clears its
 *     stale flag, keeps owner edits, merges service facts, touches no other row;
 *   - `syncDiscoveredResources` does not mark stale a row first seen less than
 *     `FRESH_RESOURCE_STALE_GRACE_MS` ago;
 *
 * A mission no longer lists resources: a created resource is reached when the account's
 * rules put it in a label the mission picks (ADR
 * each-label-carries-its-rights-a-mission-picks-labels), proven by `label-holdings.test.ts`
 * and the execution suites.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  FRESH_RESOURCE_STALE_GRACE_MS,
  NotFoundError,
  type Store,
} from '../../../src/server/store/index.ts';
import { openTestStore, type TestStore } from '../../support/store/testing.ts';
const MINUTE = 60_000;

describe('created resources in the store', () => {
  let t: TestStore;
  let store: Store;
  let creator: string;
  let account: string;

  beforeEach(async () => {
    t = openTestStore();
    store = t.store;
    creator = (
      await store.users.upsertFromIdp({ issuer: 'http://idp.test', subject: 'c', email: 'c@x' })
    ).id;
    const create = (service: string) =>
      store.accounts.create({
        service,
        firstUserId: creator,
        displayName: service,
        credential: null,
      });
    account = (await create('github')).id;
    await store.accounts.syncDiscoveredResources(account, [
      { ref: 'acme/a', displayName: 'A', metadata: { kept: 1, replaced: 'old' } },
      { ref: 'acme/b', displayName: 'B' },
    ]);
  });
  afterEach(() => store.close());

  const rows = () => store.accounts.listResources(account);
  const row = async (ref: string) => (await rows()).find((r) => r.ref === ref);

  describe('upsertDiscoveredResources', () => {
    it('inserts a new ref with no label of the service; other rows untouched', async () => {
      const before = await rows();
      t.clock.advance(MINUTE);
      const [created, ...more] = await store.accounts.upsertDiscoveredResources(account, [
        { ref: 'acme/new', displayName: 'New', metadata: { url: 'u' } },
      ]);
      expect(more).toEqual([]);
      expect(created).toMatchObject({
        ref: 'acme/new',
        displayName: 'New',
        serviceLabel: null,
        labels: [],
        metadata: { url: 'u' },
        staleSince: null,
      });
      const after = await rows();
      expect(after.filter((r) => r.ref !== 'acme/new')).toEqual(before);
    });

    it('a known ref: stale flag cleared, service facts merged, owner edits kept', async () => {
      const a = (await row('acme/a'))!;
      await store.accounts.setResourceDisplayName(a.id, 'Owner name');
      await store.accounts.setResourceHidden(a.id, true);
      t.clock.advance(FRESH_RESOURCE_STALE_GRACE_MS + MINUTE);
      await store.accounts.syncDiscoveredResources(account, [{ ref: 'acme/b', displayName: 'B' }]);
      expect((await row('acme/a'))?.staleSince).not.toBeNull();

      const [again] = await store.accounts.upsertDiscoveredResources(account, [
        { ref: 'acme/a', displayName: 'Upstream', metadata: { replaced: 'new', url: 'u' } },
      ]);
      expect(again).toMatchObject({
        id: a.id,
        displayName: 'Owner name',
        hidden: true,
        staleSince: null,
        metadata: { kept: 1, replaced: 'new', url: 'u' },
      });
    });

    it("keeps an SDK 6 resource's type, parent and rule fields; an answer omitting them keeps them", async () => {
      const [made] = await store.accounts.upsertDiscoveredResources(account, [
        {
          ref: 'acme/web:main',
          displayName: 'main',
          level: 'branch',
          parentRef: 'acme/web',
          fields: { protection: 'protected' },
        },
      ]);
      expect(made).toMatchObject({
        level: 'branch',
        parentRef: 'acme/web',
        fields: { protection: 'protected' },
      });
      const [again] = await store.accounts.upsertDiscoveredResources(account, [
        { ref: 'acme/web:main', displayName: 'main' },
      ]);
      expect(again).toMatchObject({ parentRef: 'acme/web', fields: { protection: 'protected' } });
      const [cleared] = await store.accounts.upsertDiscoveredResources(account, [
        { ref: 'acme/web:main', displayName: 'main', parentRef: null, fields: null },
      ]);
      expect(cleared).toMatchObject({ parentRef: null, fields: null });
    });

    it('returns the rows of the given refs only, once each, and refuses an unknown account', async () => {
      const got = await store.accounts.upsertDiscoveredResources(account, [
        { ref: 'acme/x', displayName: 'X' },
        { ref: 'acme/x', displayName: 'X again' },
      ]);
      expect(got.map((r) => [r.ref, r.displayName])).toEqual([['acme/x', 'X']]);
      await expect(
        store.accounts.upsertDiscoveredResources('nope', [{ ref: 'r', displayName: 'r' }]),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });

  describe('the stale grace of a fresh row', () => {
    it('a discovery that misses a row first seen within 15 minutes keeps it; past that, stale', async () => {
      t.clock.advance(MINUTE);
      await store.accounts.upsertDiscoveredResources(account, [
        { ref: 'acme/new', displayName: 'New' },
      ]);
      const listed = [
        { ref: 'acme/a', displayName: 'A' },
        { ref: 'acme/b', displayName: 'B' },
      ];
      t.clock.advance(FRESH_RESOURCE_STALE_GRACE_MS - MINUTE);
      await store.accounts.syncDiscoveredResources(account, listed);
      expect((await row('acme/new'))?.staleSince).toBeNull();

      t.clock.advance(2 * MINUTE);
      await store.accounts.syncDiscoveredResources(account, listed);
      expect((await row('acme/new'))?.staleSince).toBe(t.clock.now().toISOString());
    });

    it('a stale row that comes back is fresh again: protected anew', async () => {
      t.clock.advance(FRESH_RESOURCE_STALE_GRACE_MS + MINUTE);
      await store.accounts.syncDiscoveredResources(account, [{ ref: 'acme/b', displayName: 'B' }]);
      expect((await row('acme/a'))?.staleSince).not.toBeNull();
      t.clock.advance(MINUTE);
      await store.accounts.upsertDiscoveredResources(account, [
        { ref: 'acme/a', displayName: 'A' },
      ]);
      t.clock.advance(MINUTE);
      await store.accounts.syncDiscoveredResources(account, [{ ref: 'acme/b', displayName: 'B' }]);
      expect((await row('acme/a'))?.staleSince).toBeNull();
    });
  });
});
