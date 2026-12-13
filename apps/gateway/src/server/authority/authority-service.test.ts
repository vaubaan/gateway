import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RegistryCatalogIndex } from '../compose/registry';
import { fakePlugin } from '../../../tests/support/compose/testing';
import { openMemoryStore, type Store } from '../store';
import { StubEncryptor } from '../../../tests/support/store/testing';
import type { AccountRecord, Principal, UserRecord } from '../store/types';
import { AccountAuthorityService } from './authority-service';
import {
  explicitRiskIdsOf,
  fullCatalogRiskIds,
  uncoveredRisks,
} from '../../lib/authority/catalog-authority';

/** The fake plugin's catalog as explicit ids: `acme.thing-write` is env-scoped. */
const ACME_FULL = [
  'acme.read-things',
  'acme[staging].thing-write',
  'acme[prod].thing-write',
  'acme.uncategorized-write',
];
const READ = 'acme.read-things';
const WRITE_STAGING = 'acme[staging].thing-write';
const WRITE_PROD = 'acme[prod].thing-write';

describe('AccountAuthorityService', () => {
  let store: Store;
  let registry: PluginRegistry;
  let authority: AccountAuthorityService;
  let ada: UserRecord;
  let bob: UserRecord;

  beforeEach(async () => {
    registry = new PluginRegistry([fakePlugin()]);
    store = openMemoryStore({
      encryptor: new StubEncryptor(),
      catalog: new RegistryCatalogIndex(registry),
    });
    authority = new AccountAuthorityService({
      registry,
      users: store.users,
      groups: store.groups,
      accounts: store.accounts,
      shares: store.shares,
    });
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

  function connect(owner: AccountRecord['owner'], service = 'acme'): Promise<AccountRecord> {
    return store.accounts.create({ service, owner, displayName: 'Acme', credential: null });
  }

  function share(account: AccountRecord, target: Principal) {
    return store.shares.create({ accountId: account.id, target, createdByUserId: ada.id });
  }

  describe('owner', () => {
    it('gives the owner the full catalog as an explicit enumeration, with no share', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      const held = await authority.authorityOf(ada, account);
      expect(held).toEqual({
        accountId: account.id,
        service: 'acme',
        basis: 'owner',
        riskIds: ACME_FULL,
      });
      expect(held.riskIds.every((id) => !/[*?]/.test(id))).toBe(true);
    });

    it('gives nobody else anything', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      expect(await authority.authorityOf(bob, account)).toMatchObject({
        basis: 'none',
        riskIds: [],
      });
    });

    it('treats every current member of an owner group as an owner, recomputed on each call', async () => {
      const group = await store.groups.getOrCreate('github-admins', 'local', null);
      await store.groups.addMember(group.id, bob.id);
      const account = await connect({ kind: 'group', id: group.id });
      expect((await authority.authorityOf(bob, account)).basis).toBe('owner');
      expect((await authority.authorityOf(ada, account)).basis).toBe('none');

      await store.groups.removeMember(group.id, bob.id);
      await store.groups.addMember(group.id, ada.id);
      expect((await authority.authorityOf(bob, account)).riskIds).toEqual([]);
      expect((await authority.authorityOf(ada, account)).riskIds).toEqual(ACME_FULL);
    });

    it('holds nothing on an account whose service has no registered plugin', async () => {
      const account = await connect({ kind: 'user', id: ada.id }, 'ghost');
      expect(await authority.authorityOf(ada, account)).toMatchObject({
        basis: 'none',
        riskIds: [],
      });
    });

    it('holds nothing once the user was removed from the IdP, even on their own account', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      await store.users.markRemoved(ada.id);
      expect(await authority.authorityOf(ada, account)).toMatchObject({ basis: 'none' });
      expect(await authority.accountsOf(ada)).toEqual([]);
      expect(await authority.authorityOf({ id: 'nobody' }, account)).toMatchObject({
        basis: 'none',
      });
    });
  });

  describe('shares', () => {
    it('gives the beneficiary the whole catalog, as the owner holds it', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      await share(account, { kind: 'user', id: bob.id });
      expect(await authority.authorityOf(bob, account)).toEqual({
        accountId: account.id,
        service: 'acme',
        basis: 'share',
        riskIds: ACME_FULL,
      });
    });

    it('reaches the user directly or through one of their groups, and no one else', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      const team = await store.groups.getOrCreate('team', 'local', null);
      const other = await store.groups.getOrCreate('other', 'local', null);
      await store.groups.addMember(team.id, bob.id);
      await share(account, { kind: 'group', id: other.id });
      expect((await authority.authorityOf(bob, account)).basis).toBe('none');
      await share(account, { kind: 'group', id: team.id });
      expect(await authority.authorityOf(bob, account)).toMatchObject({
        basis: 'share',
        riskIds: ACME_FULL,
      });
    });

    it('keeps the shares of each account apart', async () => {
      const first = await connect({ kind: 'user', id: ada.id });
      const second = await connect({ kind: 'user', id: ada.id });
      await share(first, { kind: 'user', id: bob.id });
      expect((await authority.authorityOf(bob, first)).riskIds).toEqual(ACME_FULL);
      expect((await authority.authorityOf(bob, second)).basis).toBe('none');
    });

    it('drops a revoked share from the next answer', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      const direct = await share(account, { kind: 'user', id: bob.id });
      expect((await authority.authorityOf(bob, account)).riskIds).toEqual(ACME_FULL);
      await store.shares.revoke({ accountId: direct.accountId, shareId: direct.id });
      expect(await authority.authorityOf(bob, account)).toMatchObject({
        basis: 'none',
        riskIds: [],
      });
    });

    it('is recomputed from the current membership, never from a snapshot', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      const team = await store.groups.getOrCreate('team', 'local', null);
      await share(account, { kind: 'group', id: team.id });
      // The same service instance, asked three times around two membership changes.
      expect((await authority.authorityOf(bob, account)).riskIds).toEqual([]);
      await store.groups.addMember(team.id, bob.id);
      expect((await authority.authorityOf(bob, account)).riskIds).toEqual(ACME_FULL);
      await store.groups.removeMember(team.id, bob.id);
      expect((await authority.authorityOf(bob, account)).riskIds).toEqual([]);
    });

    it('lets the owner keep the full catalog whatever is shared', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      await share(account, { kind: 'user', id: bob.id });
      expect((await authority.authorityOf(ada, account)).riskIds).toEqual(ACME_FULL);
    });

    it('lists the accounts a user owns or received, once each', async () => {
      const group = await store.groups.getOrCreate('platform', 'local', null);
      await store.groups.addMember(group.id, ada.id);
      const own = await connect({ kind: 'user', id: ada.id });
      const viaGroup = await connect({ kind: 'group', id: group.id });
      const shared = await connect({ kind: 'user', id: bob.id });
      const notMine = await connect({ kind: 'user', id: bob.id });
      await store.shares.create({
        accountId: shared.id,
        target: { kind: 'user', id: ada.id },
        createdByUserId: bob.id,
      });
      await store.shares.create({
        accountId: shared.id,
        target: { kind: 'group', id: group.id },
        createdByUserId: bob.id,
      });
      const mine = await authority.accountsOf(ada);
      expect(mine.map((c) => c.id).sort()).toEqual([own.id, viaGroup.id, shared.id].sort());
      expect(mine.map((c) => c.id)).not.toContain(notMine.id);
    });
  });

  describe('gapsOf — the re-check of an authority already granted', () => {
    it('finds no gap for the owner and reads neither groups nor shares for a user-owned account', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      const reads: string[] = [];
      const counting = new AccountAuthorityService({
        registry,
        users: store.users,
        accounts: store.accounts,
        groups: {
          groupsOf: (id) => {
            reads.push('groups');
            return store.groups.groupsOf(id);
          },
        },
        shares: {
          listActiveForTargets: (principals, accountId) => {
            reads.push('shares');
            return store.shares.listActiveForTargets(principals, accountId);
          },
        },
      });
      expect(await counting.gapsOf(ada, [{ account, riskIds: [READ, WRITE_PROD] }])).toEqual({
        subjectRemoved: false,
        gaps: [],
      });
      expect(reads).toEqual([]);
    });

    it('reads the groups once for several group-owned accounts', async () => {
      const group = await store.groups.getOrCreate('platform', 'local', null);
      await store.groups.addMember(group.id, ada.id);
      const first = await connect({ kind: 'group', id: group.id });
      const second = await connect({ kind: 'group', id: group.id });
      let groupReads = 0;
      const counting = new AccountAuthorityService({
        registry,
        users: store.users,
        accounts: store.accounts,
        shares: store.shares,
        groups: {
          groupsOf: (id) => {
            groupReads += 1;
            return store.groups.groupsOf(id);
          },
        },
      });
      const { gaps } = await counting.gapsOf(ada, [
        { account: first, riskIds: [READ] },
        { account: second, riskIds: [READ] },
      ]);
      expect(gaps).toEqual([]);
      expect(groupReads).toBe(1);
    });

    it('finds no gap where a share reaches the user, and names every id where none does', async () => {
      const shared = await connect({ kind: 'user', id: ada.id });
      const unshared = await connect({ kind: 'user', id: ada.id });
      await share(shared, { kind: 'user', id: bob.id });
      expect(
        await authority.gapsOf(bob, [
          { account: shared, riskIds: [WRITE_PROD, READ, WRITE_STAGING] },
          { account: unshared, riskIds: [READ, WRITE_PROD] },
        ]),
      ).toEqual({
        subjectRemoved: false,
        gaps: [{ accountId: unshared.id, uncovered: [READ, WRITE_PROD] }],
      });
    });

    it('counts a supposed share as made, for its target only', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      const question = [{ account, riskIds: [READ] }];
      const toBob = { accountId: account.id, target: { kind: 'user', id: bob.id } } as const;
      expect((await authority.gapsOf(bob, question, toBob)).gaps).toEqual([]);
      expect((await authority.gapsOf(bob, question)).gaps).toHaveLength(1);
      const elsewhere = { ...toBob, accountId: 'another-account' };
      expect((await authority.gapsOf(bob, question, elsewhere)).gaps).toHaveLength(1);
    });

    it('still asks for access to an account whose labels grant nothing, and only access', async () => {
      // A mission picking labels that grant nothing yet still holds the account: losing
      // access loses it (ADR each-label-carries-its-rights-a-mission-picks-labels).
      const account = await connect({ kind: 'user', id: ada.id });
      expect((await authority.gapsOf(bob, [{ account, riskIds: [] }])).gaps).toEqual([
        { accountId: account.id, uncovered: [] },
      ]);
      expect((await authority.gapsOf(ada, [{ account, riskIds: [] }])).gaps).toEqual([]);
    });

    it('reports a removed user as holding nothing anywhere', async () => {
      const account = await connect({ kind: 'user', id: ada.id });
      await store.users.markRemoved(ada.id);
      expect(await authority.gapsOf(ada, [{ account, riskIds: [READ] }])).toEqual({
        subjectRemoved: true,
        gaps: [{ accountId: account.id, uncovered: [READ] }],
      });
    });

    it('observes a membership change on the very next check', async () => {
      const group = await store.groups.getOrCreate('platform', 'local', null);
      await store.groups.addMember(group.id, bob.id);
      const account = await connect({ kind: 'group', id: group.id });
      const question = [{ account, riskIds: [READ] }];
      expect((await authority.gapsOf(bob, question)).gaps).toEqual([]);
      await store.groups.removeMember(group.id, bob.id);
      expect((await authority.gapsOf(bob, question)).gaps).toHaveLength(1);
      await store.groups.addMember(group.id, bob.id);
      expect((await authority.gapsOf(bob, question)).gaps).toEqual([]);
    });
  });
});

describe('explicit enumeration', () => {
  it('expands an env-scoped entry into one id per acceptable env', () => {
    const catalog = fakePlugin().catalog;
    expect(fullCatalogRiskIds(catalog)).toEqual(ACME_FULL);
    const write = catalog.risks.find((r) => r.id === 'acme.thing-write');
    if (!write) throw new Error('fixture risk missing');
    expect(explicitRiskIdsOf(write)).toEqual([
      'acme[staging].thing-write',
      'acme[prod].thing-write',
    ]);
  });

  it('names what an authority does not cover, in request order', () => {
    expect(
      uncoveredRisks({ riskIds: ['a.read', 'a[staging].write'] }, [
        'a[prod].write',
        'a.read',
        'a.admin',
      ]),
    ).toEqual(['a[prod].write', 'a.admin']);
    expect(uncoveredRisks({ riskIds: [] }, [])).toEqual([]);
  });
});
