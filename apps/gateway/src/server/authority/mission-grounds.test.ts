import type { AdminAuditEntry } from '@vaubaan/gateway-core';
import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RegistryCatalogIndex } from '../compose/registry';
import { fakePlugin } from '../../../tests/support/compose/testing';
import { API_KEY_SPEC, fixturePlugin } from '../../../tests/support/accounts/testing';
import { silentLogger } from '../logging';
import { openMemoryStore, type Store } from '../store';
import { ManualClock } from '../store/clock';
import { sortAccount } from '../../../tests/support/store/labels';
import { StubEncryptor } from '../../../tests/support/store/testing';
import type { AccountRecord, MissionRecord, UserRecord } from '../store/types';
import { createAuthorityModule, MissionGrounds, partitionOf, type AuthorityModule } from './index';

const READ = 'acme.read-things';
const WRITE_STAGING = 'acme[staging].thing-write';
const WRITE_PROD = 'acme[prod].thing-write';
const OTHER_READ = 'other.read-things';

describe('MissionGrounds — the accounts a mission lost, derived', () => {
  let store: Store;
  let clock: ManualClock;
  let authority: AuthorityModule;
  let ada: UserRecord;
  let bob: UserRecord;

  beforeEach(async () => {
    const registry = new PluginRegistry([
      fakePlugin(),
      fixturePlugin({ id: 'other', credential: API_KEY_SPEC }),
    ]);
    store = openMemoryStore({
      encryptor: new StubEncryptor(),
      catalog: new RegistryCatalogIndex(registry),
    });
    clock = new ManualClock();
    authority = createAuthorityModule({ store, registry, logger: silentLogger, clock });
    ada = await store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|ada',
      email: 'ada@example.com',
    });
    bob = await store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
    });
  });
  afterEach(async () => {
    await store.close();
  });

  const connect = (first: UserRecord, service = 'acme'): Promise<AccountRecord> =>
    store.accounts.create({
      service,
      firstUserId: first.id,
      displayName: service,
      credential: null,
    });

  /** Adds `u` as a user of the account. */
  const share = (account: AccountRecord, u: UserRecord) => store.accountUsers.add(account.id, u.id);

  const mission = (
    creator: UserRecord,
    accounts: readonly AccountRecord[],
    riskIds: readonly string[],
  ): Promise<MissionRecord> =>
    store.missions.create({
      name: 'A mission',
      creatorUserId: creator.id,
      // Each account gets one label granting the risks of its service the test names; the
      // mission picks it (ADR each-label-carries-its-rights-a-mission-picks-labels).
      accounts: accounts.map((c) => {
        const own = riskIds.filter(
          (id) => id.startsWith(`${c.service}.`) || id.startsWith(`${c.service}[`),
        );
        const ids = sortAccount(store, c.id, {
          labels: { work: { rights: Object.fromEntries(own.map((id) => [id, 'auto' as const])) } },
        });
        return { accountId: c.id, labelIds: [ids.work!] };
      }),
    });

  /** The administrative entries of the trail, oldest first. */
  const adminTrail = async (): Promise<AdminAuditEntry[]> =>
    (await store.audit.list({ kind: 'admin' })).filter(
      (entry): entry is Extract<typeof entry, { kind: 'admin' }> => entry.kind === 'admin',
    );

  describe('check', () => {
    it('loses nothing on accounts that are there, whoever created the mission', async () => {
      const account = await connect(ada);
      const m = await mission(ada, [account], [READ, WRITE_PROD]);
      expect(await authority.grounds.check(m)).toEqual([]);
    });

    it('never reads who reaches the mission: the creator removed or deactivated loses nothing (A3)', async () => {
      const account = await connect(ada);
      await share(account, bob);
      const m = await mission(bob, [account], [WRITE_STAGING, READ]);
      await store.accountUsers.remove(account.id, bob.id);
      expect(await authority.grounds.check(m)).toEqual([]);
      await store.users.markRemoved(bob.id);
      expect(await authority.grounds.check(m)).toEqual([]);
      await store.accounts.markExpired(account.id);
      expect(await authority.grounds.check(m)).toEqual([]);
    });

    it("account-revoked: the account's part is lost, with the rights it carried", async () => {
      const account = await connect(ada);
      const m = await mission(ada, [account], [READ]);
      await store.accounts.revoke(account.id);
      expect(await authority.grounds.check(m)).toEqual([
        { accountId: account.id, cause: 'account-revoked', uncovered: [READ] },
      ]);
    });

    it('account-missing: an account of the mission is no longer in the store', async () => {
      const account = await connect(ada);
      const m = await mission(ada, [account], [READ]);
      const grounds = new MissionGrounds({
        missions: store.missions,
        accounts: { getById: async () => null },
        audit: store.audit,
        clock,
        logger: silentLogger,
      });
      expect(await grounds.check(m)).toEqual([
        { accountId: account.id, cause: 'account-missing', uncovered: [] },
      ]);
    });

    it("takes each account with its own partition of the rights, in the mission's order", async () => {
      const acme = await connect(ada);
      const other = await connect(ada, 'other');
      const m = await mission(ada, [acme, other], [READ, OTHER_READ]);
      expect(partitionOf(m, acme.id)).toEqual([READ]);
      expect(partitionOf(m, other.id)).toEqual([OTHER_READ]);
      await store.accounts.revoke(other.id);
      await store.accounts.revoke(acme.id);
      expect(await authority.grounds.check(m)).toEqual([
        { accountId: acme.id, cause: 'account-revoked', uncovered: [READ] },
        { accountId: other.id, cause: 'account-revoked', uncovered: [OTHER_READ] },
      ]);
    });
  });

  describe('inspect — what every reader sees', () => {
    it('a revoked account takes its part only: the mission stays active and serves the others', async () => {
      const acme = await connect(ada);
      const other = await connect(ada, 'other');
      const m = await mission(ada, [acme, other], [READ, OTHER_READ]);
      await store.accounts.revoke(acme.id);
      const inspected = await authority.grounds.inspect(m);
      expect(inspected.mission).toBe(m);
      expect(inspected.lost.map((p) => p.accountId)).toEqual([acme.id]);
    });

    it('a mission whose every account is revoked stays active: never a whole-mission verdict', async () => {
      const acme = await connect(ada);
      const other = await connect(ada, 'other');
      const m = await mission(ada, [acme, other], [READ, OTHER_READ]);
      await store.accounts.revoke(acme.id);
      await store.accounts.revoke(other.id);
      const inspected = await authority.grounds.inspect(m);
      expect(inspected.mission.status).toBe('active');
      expect(inspected.lost).toHaveLength(2);
      expect((await store.missions.getById(m.id))?.status).toBe('active');
    });

    it('never checks a mission the store does not hold as active', async () => {
      const account = await connect(ada);
      const m = await mission(ada, [account], [READ]);
      const revoked = await store.missions.setStatus(m.id, 'revoked');
      await store.accounts.revoke(account.id);
      expect(await authority.grounds.inspect(revoked)).toEqual({ mission: revoked, lost: [] });
    });
  });

  describe('watchAccount — around a revocation', () => {
    it('audits the account each mission lost, naming the user who revoked, and stores nothing', async () => {
      const acme = await connect(ada);
      const other = await connect(ada, 'other');
      const m = await mission(ada, [acme, other], [READ, OTHER_READ]);

      const watch = await authority.grounds.watchAccount(acme.id);
      await store.accounts.revoke(acme.id);
      const shift = await watch.settle(ada.id);

      expect(shift).toEqual({ partsLost: [expect.objectContaining({ id: m.id })] });
      expect(await adminTrail()).toEqual([
        expect.objectContaining({
          user_id: ada.id,
          act: 'mission-account-lost',
          object: { type: 'mission', id: m.id },
          before: { status: 'active', lost: [] },
          after: {
            status: 'active',
            lost: [{ account_id: acme.id, cause: 'account-revoked' }],
            newly_lost: [{ account_id: acme.id, cause: 'account-revoked' }],
          },
        }),
      ]);
      expect((await store.missions.getById(m.id))?.status).toBe('active');
    });

    it('a single-account mission loses its account the same way: no mission-orphaned is written', async () => {
      const account = await connect(ada);
      await mission(ada, [account], [READ]);
      const watch = await authority.grounds.watchAccount(account.id);
      await store.accounts.revoke(account.id);
      await watch.settle(ada.id);
      expect((await adminTrail()).map((e) => e.act)).toEqual(['mission-account-lost']);
    });

    it('tells the notifications of each mission that lost an account, naming the actor, once', async () => {
      const told: [string, string][] = [];
      const notified = createAuthorityModule({
        store,
        registry: new PluginRegistry([
          fakePlugin(),
          fixturePlugin({ id: 'other', credential: API_KEY_SPEC }),
        ]),
        logger: silentLogger,
        clock,
        notifications: {
          missionAccountLost: (missionId, actorId) => told.push([missionId, actorId]),
        },
      });
      const acme = await connect(ada);
      const other = await connect(ada, 'other');
      const m = await mission(ada, [acme, other], [READ, OTHER_READ]);

      const revoking = await notified.grounds.watchAccount(other.id);
      const twice = await notified.grounds.watchAccount(other.id);
      await store.accounts.revoke(other.id);
      await revoking.settle(ada.id);
      // Settled again by a second watch of the same act: recorded once, told once.
      await twice.settle(bob.id);

      expect(told).toEqual([[m.id, ada.id]]);
      expect((await adminTrail()).map((e) => [e.act, e.user_id])).toEqual([
        ['mission-account-lost', ada.id],
      ]);
    });

    it('writes nothing when the act took no account, and leaves out a mission revoked during it', async () => {
      const account = await connect(ada);
      const revokedMeanwhile = await mission(ada, [account], [READ]);
      const untouched = await connect(ada, 'other');
      await mission(ada, [untouched], [OTHER_READ]);

      const quiet = await authority.grounds.watchAccount(untouched.id);
      expect(await quiet.settle(ada.id)).toEqual({ partsLost: [] });

      const watch = await authority.grounds.watchAccount(account.id);
      await store.accounts.revoke(account.id);
      await store.missions.setStatus(revokedMeanwhile.id, 'revoked');
      expect(await watch.settle(ada.id)).toEqual({ partsLost: [] });
      expect(await adminTrail()).toEqual([]);
    });
  });
});
