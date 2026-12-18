import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RegistryCatalogIndex } from '../compose/registry';
import { fakePlugin } from '../../../tests/support/compose/testing';
import { openMemoryStore, type Store } from '../store';
import { StubEncryptor } from '../../../tests/support/store/testing';
import type { AccountRecord, UserRecord } from '../store/types';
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
      accounts: store.accounts,
      accountUsers: store.accountUsers,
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

  function connect(firstUserId: string, service = 'acme'): Promise<AccountRecord> {
    return store.accounts.create({ service, firstUserId, displayName: 'Acme', credential: null });
  }

  describe('a user of the account', () => {
    it('holds the full catalog as an explicit enumeration', async () => {
      const account = await connect(ada.id);
      const held = await authority.authorityOf(ada, account);
      expect(held).toEqual({
        accountId: account.id,
        service: 'acme',
        basis: 'user',
        riskIds: ACME_FULL,
      });
      expect(held.riskIds.every((id) => !/[*?]/.test(id))).toBe(true);
    });

    it('is any user, all equals: the one added later holds what the first one does', async () => {
      const account = await connect(ada.id);
      await store.accountUsers.add(account.id, bob.id);
      expect(await authority.authorityOf(bob, account)).toEqual(
        await authority.authorityOf(ada, account),
      );
    });

    it('gives nobody else anything, a group member included', async () => {
      const account = await connect(ada.id);
      const group = await store.groups.getOrCreate('platform', 'local', null);
      await store.groups.addMember(group.id, ada.id);
      await store.groups.addMember(group.id, bob.id);
      expect(await authority.authorityOf(bob, account)).toEqual({
        accountId: account.id,
        service: 'acme',
        basis: 'none',
        riskIds: [],
      });
    });

    it('holds nothing on an account whose service has no registered plugin', async () => {
      const account = await connect(ada.id, 'unknown-service');
      expect((await authority.authorityOf(ada, account)).basis).toBe('none');
    });

    it('holds nothing once deactivated, and everything again once reactivated', async () => {
      const account = await connect(ada.id);
      await store.users.markRemoved(ada.id);
      expect((await authority.authorityOf(ada, account)).basis).toBe('none');
      expect(await authority.accountsOf(ada)).toEqual([]);
      await store.users.reactivate(ada.id);
      expect((await authority.authorityOf(ada, account)).basis).toBe('user');
    });

    it('lists the accounts a user is a user of, once each', async () => {
      const mine = await connect(ada.id);
      const added = await connect(bob.id);
      await store.accountUsers.add(added.id, ada.id);
      const notMine = await connect(bob.id);
      const listed = (await authority.accountsOf(ada)).map((c) => c.id);
      expect(listed).toEqual([mine.id, added.id]);
      expect(listed).not.toContain(notMine.id);
    });
  });

  describe('gapsOf — the re-check of an authority already granted', () => {
    it('finds no gap for a user, and names every id of an account they are not a user of', async () => {
      const used = await connect(ada.id);
      await store.accountUsers.add(used.id, bob.id);
      const other = await connect(ada.id);
      expect(
        await authority.gapsOf(bob, [
          { account: used, riskIds: [WRITE_PROD, READ, WRITE_STAGING] },
          { account: other, riskIds: [READ, WRITE_PROD] },
        ]),
      ).toEqual({
        subjectRemoved: false,
        gaps: [{ accountId: other.id, uncovered: [READ, WRITE_PROD] }],
      });
    });

    it('still asks for access to an account whose labels grant nothing, and only access', async () => {
      // A mission picking labels that grant nothing yet still holds the account: losing
      // access loses it (ADR each-label-carries-its-rights-a-mission-picks-labels).
      const account = await connect(ada.id);
      expect((await authority.gapsOf(bob, [{ account, riskIds: [] }])).gaps).toEqual([
        { accountId: account.id, uncovered: [] },
      ]);
      expect((await authority.gapsOf(ada, [{ account, riskIds: [] }])).gaps).toEqual([]);
    });

    it('reports a deactivated user as holding nothing anywhere', async () => {
      const account = await connect(ada.id);
      await store.users.markRemoved(ada.id);
      expect(await authority.gapsOf(ada, [{ account, riskIds: [READ] }])).toEqual({
        subjectRemoved: true,
        gaps: [{ accountId: account.id, uncovered: [READ] }],
      });
    });

    it('observes a user removed or added on the very next check', async () => {
      const account = await connect(ada.id);
      await store.accountUsers.add(account.id, bob.id);
      const question = [{ account, riskIds: [READ] }];
      expect((await authority.gapsOf(bob, question)).gaps).toEqual([]);
      await store.accountUsers.remove(account.id, bob.id);
      expect((await authority.gapsOf(bob, question)).gaps).toHaveLength(1);
      await store.accountUsers.add(account.id, bob.id);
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
