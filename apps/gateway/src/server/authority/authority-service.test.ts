import { PluginRegistry } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RegistryCatalogIndex } from '../compose/registry';
import { fakePlugin } from '../../../tests/support/compose/testing';
import { openMemoryStore, type Store } from '../store';
import { StubEncryptor } from '../../../tests/support/store/testing';
import type { AccountRecord, UserRecord } from '../store/types';
import { AccountAuthorityService } from './authority-service';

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
    it('holds the authority of a user of the account', async () => {
      const account = await connect(ada.id);
      expect(await authority.authorityOf(ada, account)).toEqual({
        accountId: account.id,
        service: 'acme',
        basis: 'user',
      });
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
});
