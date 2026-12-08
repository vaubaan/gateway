/**
 * Accounts (encrypted credentials, resources) and shares (an account and a target,
 * nothing else). Spec §2.2, §6.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError, type Store } from '../../../src/server/store/index.ts';
import {
  makeUnowned,
  openTestStore,
  withServiceLabels,
  type TestStore,
} from '../../support/store/testing.ts';

describe('accounts repository', () => {
  let t: TestStore;
  let store: Store;
  let owner: string;
  let group: string;

  beforeEach(async () => {
    t = openTestStore();
    store = t.store;
    owner = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'o',
        email: 'o@x',
      })
    ).id;
    group = (await store.groups.getOrCreate('github-admins', 'idp', 'idp')).id;
  });
  afterEach(() => store.close());

  it('creates a user-owned account and seals the credential with the account id', async () => {
    const c = await store.accounts.create({
      service: 'github',
      owner: { kind: 'user', id: owner },
      displayName: 'GitHub (acme)',
      credential: 'ghp_secret',
      credentialExpiresAt: '2027-01-01T00:00:00.000Z',
      metadata: { installation_id: 42 },
    });
    expect(c).toMatchObject({
      service: 'github',
      owner: { kind: 'user', id: owner },
      status: 'active',
      keyVersion: 1,
      credentialExpiresAt: '2027-01-01T00:00:00.000Z',
      metadata: { installation_id: 42 },
    });
    expect(t.encryptor.sealCalls).toEqual([{ associatedData: c.id }]);
    expect(await store.accounts.getCredential(c.id)).toBe('ghp_secret');

    // The blob is bound to the account id: moving it to another row fails to open.
    const other = await store.accounts.create({
      service: 'github',
      owner: { kind: 'user', id: owner },
      displayName: 'other',
      credential: null,
    });
    const blob = store.db
      .prepare<[string], { credential_blob: Buffer }>(
        'SELECT credential_blob FROM accounts WHERE id = ?',
      )
      .get(c.id)?.credential_blob;
    store.db
      .prepare('UPDATE accounts SET credential_blob = ?, key_version = 1 WHERE id = ?')
      .run(blob, other.id);
    await expect(store.accounts.getCredential(other.id)).rejects.toThrow(/associated data/);
  });

  it('never exposes the ciphertext on the record', async () => {
    const c = await store.accounts.create({
      service: 'github',
      owner: { kind: 'user', id: owner },
      displayName: 'x',
      credential: 'ghp_plain_secret_value',
    });
    expect(Object.keys(c)).not.toContain('credentialBlob');
    expect(JSON.stringify(c)).not.toContain('ghp_plain_secret_value');
    expect(JSON.stringify(c)).not.toContain('credential_blob');
  });

  it('supports group ownership, transfer and the unowned state', async () => {
    const c = await store.accounts.create({
      service: 'github',
      owner: { kind: 'group', id: group },
      displayName: 'x',
      credential: null,
    });
    expect(c.owner).toEqual({ kind: 'group', id: group });
    const transferred = await store.accounts.transferOwner(c.id, { kind: 'user', id: owner });
    expect(transferred.owner).toEqual({ kind: 'user', id: owner });
    // `unowned` the way production reaches it: an owner group without member, then the sweep.
    const emptied = await makeUnowned(store, c.id);
    expect(await store.accounts.getById(c.id)).toMatchObject({
      status: 'unowned',
      owner: { kind: 'group', id: emptied.id },
    });
    const revoked = await store.accounts.revoke(c.id);
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).toBe(t.clock.now().toISOString());
    await expect(store.accounts.transferOwner(c.id, { kind: 'group', id: group })).rejects.toThrow(
      /revoked/,
    );
  });

  it('reconnection replaces the credential and reactivates an expired account', async () => {
    const c = await store.accounts.create({
      service: 'vercel',
      owner: { kind: 'user', id: owner },
      displayName: 'x',
      credential: 'old',
    });
    expect(await store.accounts.markExpired(c.id)).toBe(true);
    expect((await store.accounts.getById(c.id))?.status).toBe('expired');
    expect(await store.accounts.reconnect(c.id, 'new', null)).toBe(true);
    expect((await store.accounts.getById(c.id))?.status).toBe('active');
    expect(await store.accounts.getCredential(c.id)).toBe('new');
  });

  it('lists by service, status and owning principals', async () => {
    const mine = await store.accounts.create({
      service: 'github',
      owner: { kind: 'user', id: owner },
      displayName: 'mine',
      credential: null,
    });
    const theirs = await store.accounts.create({
      service: 'supabase',
      owner: { kind: 'group', id: group },
      displayName: 'group',
      credential: null,
    });
    expect((await store.accounts.list({ service: 'github' })).map((c) => c.id)).toEqual([mine.id]);
    expect((await store.accounts.list({ status: 'active' })).map((c) => c.id)).toEqual([
      mine.id,
      theirs.id,
    ]);
    expect(
      (
        await store.accounts.listOwnedBy([
          { kind: 'user', id: owner },
          { kind: 'group', id: group },
        ])
      ).map((c) => c.id),
    ).toEqual([mine.id, theirs.id]);
    expect(await store.accounts.listOwnedBy([])).toEqual([]);
  });

  it('syncs discovered resources by ref, keeping ids, the labels given by hand and by discovery', async () => {
    const c = await store.accounts.create({
      service: 'supabase',
      owner: { kind: 'user', id: owner },
      displayName: 'x',
      credential: null,
    });
    await withServiceLabels(store, c.id);
    const first = await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'proj-a', displayName: 'Project A' },
      { ref: 'proj-b', displayName: 'Project B' },
    ]);
    expect(first.map((r) => r.ref)).toEqual(['proj-a', 'proj-b']);
    const a = first[0];
    if (!a) throw new Error('expected a resource');
    await store.labels.createUserLabel({
      accountId: c.id,
      level: 'project',
      name: 'customer',
      pattern: null,
      itemIds: [a.id],
    });

    // Past the grace a fresh row has (FRESH_RESOURCE_STALE_GRACE_MS).
    t.clock.advance(16 * 60_000);
    const second = await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'proj-a', displayName: 'Project A (renamed)' },
      { ref: 'proj-c', displayName: 'Project C', serviceLabel: 'staging' },
    ]);
    // `proj-b` is no longer discovered: it is kept and marked stale, never deleted.
    expect(second.map((r) => [r.ref, r.labels, r.displayName, r.staleSince !== null])).toEqual([
      ['proj-a', ['customer'], 'Project A (renamed)', false],
      ['proj-b', [], 'Project B', true],
      ['proj-c', ['staging'], 'Project C', false],
    ]);
    expect(second[0]?.id).toBe(a.id);
    expect(await store.accounts.listResources(c.id)).toEqual(second);
    expect(await store.accounts.getResource(a.id)).toEqual(second[0]);
  });

  it('a label given by discovery sticks only when the account has that service label; a discovery that gives none takes it away', async () => {
    const c = await store.accounts.create({
      service: 'stripe',
      owner: { kind: 'user', id: owner },
      displayName: 'x',
      credential: null,
    });
    await withServiceLabels(store, c.id, ['test', 'live']);
    const first = await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'acct:live', displayName: 'Live', serviceLabel: 'live' },
      { ref: 'app-a', displayName: 'A', serviceLabel: 'staging' },
      { ref: 'app-b', displayName: 'B' },
    ]);
    expect(first.map((r) => [r.ref, r.labels, r.serviceLabel])).toEqual([
      ['acct:live', ['live'], 'live'],
      ['app-a', [], null],
      ['app-b', [], null],
    ]);
    const again = await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'acct:live', displayName: 'Live', serviceLabel: null },
      { ref: 'app-a', displayName: 'A' },
      { ref: 'app-b', displayName: 'B' },
    ]);
    expect(again.map((r) => r.labels)).toEqual([[], [], []]);
  });

  it('merges a discovery without touching owner edits, and never deletes', async () => {
    const c = await store.accounts.create({
      service: 'resend',
      owner: { kind: 'user', id: owner },
      displayName: 'x',
      credential: null,
    });
    await withServiceLabels(store, c.id, ['live']);
    const first = await store.accounts.syncDiscoveredResources(c.id, [
      {
        ref: 'mail.acme.com',
        displayName: 'mail.acme.com (pending)',
        metadata: { kind: 'domain', status: 'pending', internal_domains: [] },
      },
      { ref: 'acct:live', displayName: 'Acme (live)', serviceLabel: 'live' },
      { ref: 'gone', displayName: 'Gone soon' },
      { ref: 'gone', displayName: 'listed twice: the first wins' },
    ]);
    expect(first.map((r) => [r.ref, r.labels, r.hidden, r.staleSince])).toEqual([
      ['acct:live', ['live'], false, null],
      ['gone', [], false, null],
      ['mail.acme.com', [], false, null],
    ]);
    const live = first[0]!;
    const gone = first[1]!;
    const domain = first[2]!;
    expect(gone.displayName).toBe('Gone soon');
    expect(domain.metadata).toEqual({ kind: 'domain', status: 'pending', internal_domains: [] });
    expect(domain.ownerMetadata).toBeNull();

    await store.labels.createUserLabel({
      accountId: c.id,
      level: 'domain',
      name: 'transactional',
      pattern: null,
      itemIds: [domain.id],
    });
    await store.accounts.setResourceDisplayName(domain.id, 'Transactional');
    await store.accounts.setResourceHidden(gone.id, true);
    await store.accounts.setResourceOwnerMetadata(domain.id, { internal_domains: ['acme.com'] });

    t.clock.advance(16 * 60_000); // past the grace of a fresh row
    const second = await store.accounts.syncDiscoveredResources(c.id, [
      {
        ref: 'mail.acme.com',
        displayName: 'mail.acme.com',
        metadata: { kind: 'domain', status: 'verified', internal_domains: [] },
      },
      { ref: 'acct:live', displayName: 'Acme Inc (live)', serviceLabel: 'live' },
    ]);
    expect(second).toHaveLength(3);
    expect(second.find((r) => r.id === domain.id)).toMatchObject({
      labels: ['transactional'],
      displayName: 'Transactional',
      displayNameEdited: true,
      metadata: { kind: 'domain', status: 'verified', internal_domains: ['acme.com'] },
      ownerMetadata: { internal_domains: ['acme.com'] },
      discoveredAt: '2026-10-13T09:16:00.000Z',
      staleSince: null,
    });
    expect(second.find((r) => r.id === live.id)).toMatchObject({
      labels: ['live'],
      displayName: 'Acme Inc (live)',
    });
    expect(second.find((r) => r.id === gone.id)).toMatchObject({
      hidden: true,
      staleSince: '2026-10-13T09:16:00.000Z',
      discoveredAt: '2026-10-13T09:00:00.000Z',
    });

    // A discovery that says nothing of the label (absent, not null) keeps it.
    const third = await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'acct:live', displayName: 'Acme Inc' },
      { ref: 'gone', displayName: 'Back again' },
    ]);
    expect(third.find((r) => r.id === live.id)).toMatchObject({ labels: ['live'] });
    expect(third.find((r) => r.id === gone.id)).toMatchObject({ staleSince: null, hidden: true });

    // Handing the name back to discovery, and clearing the owner metadata.
    await store.accounts.setResourceDisplayName(domain.id, null);
    await store.accounts.setResourceOwnerMetadata(domain.id, null);
    const fourth = await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'mail.acme.com', displayName: 'mail.acme.com', metadata: { status: 'verified' } },
    ]);
    expect(fourth.find((r) => r.id === domain.id)).toMatchObject({
      displayName: 'mail.acme.com',
      displayNameEdited: false,
      metadata: { status: 'verified' },
      ownerMetadata: null,
    });
    await expect(store.accounts.setResourceHidden('missing', true)).rejects.toThrow(/not found/);
    await expect(store.accounts.setResourceDisplayName('missing', 'x')).rejects.toThrow(
      /not found/,
    );
    await expect(store.accounts.syncDiscoveredResources('missing', [])).rejects.toThrow(
      /not found/,
    );
  });

  it('follows the plugin’s hidden hint until the owner hides or shows the resource', async () => {
    const c = await store.accounts.create({
      service: 'github',
      owner: { kind: 'user', id: owner },
      displayName: 'x',
      credential: null,
    });
    const hiddenOf = async () =>
      Object.fromEntries(
        (await store.accounts.listResources(c.id)).map((r) => [r.ref, [r.hidden, r.hiddenEdited]]),
      );
    const first = await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'acme/app', displayName: 'acme/app' },
      { ref: 'acme/site', displayName: 'acme/site', hidden: true },
      { ref: 'octo/docs', displayName: 'octo/docs', hidden: true },
    ]);
    expect(await hiddenOf()).toEqual({
      'acme/app': [false, false],
      'acme/site': [true, false],
      'octo/docs': [true, false],
    });
    // The owner shows one hinted resource: discovery never hides it again.
    const site = first.find((r) => r.ref === 'acme/site')!;
    await store.accounts.setResourceHidden(site.id, false);
    await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'acme/app', displayName: 'acme/app', hidden: true },
      { ref: 'acme/site', displayName: 'acme/site', hidden: true },
      { ref: 'octo/docs', displayName: 'octo/docs' },
    ]);
    // An untouched row follows the hint both ways; the owner's choice stays.
    expect(await hiddenOf()).toEqual({
      'acme/app': [true, false],
      'acme/site': [false, true],
      'octo/docs': [false, false],
    });
    // A creating call's answer says nothing of the hint: a known row keeps its mark.
    await store.accounts.upsertDiscoveredResources(c.id, [
      { ref: 'acme/app', displayName: 'acme/app' },
    ]);
    expect((await hiddenOf())['acme/app']).toEqual([true, false]);
  });

  it('refreshes, expires, reconnects and revokes without ever resurrecting a revoked account', async () => {
    const c = await store.accounts.create({
      service: 'supabase',
      owner: { kind: 'user', id: owner },
      displayName: 'x',
      credential: 'token-1',
    });

    expect(
      await store.accounts.refreshCredential(c.id, 'token-2', '2027-01-01T00:00:00.000Z'),
    ).toBe(true);
    expect(await store.accounts.getCredential(c.id)).toBe('token-2');
    expect((await store.accounts.getById(c.id))?.credentialExpiresAt).toBe(
      '2027-01-01T00:00:00.000Z',
    );

    expect(await store.accounts.markExpired(c.id)).toBe(true);
    expect(await store.accounts.markExpired(c.id)).toBe(false);
    // An expired account is not refreshed behind the owner's back…
    expect(await store.accounts.refreshCredential(c.id, 'token-3')).toBe(false);
    expect(await store.accounts.getCredential(c.id)).toBe('token-2');
    // …the owner reconnects it.
    expect(await store.accounts.reconnect(c.id, 'token-4')).toBe(true);
    expect(await store.accounts.getById(c.id)).toMatchObject({ status: 'active' });

    const revoked = await store.accounts.revoke(c.id);
    expect(revoked).toMatchObject({
      status: 'revoked',
      keyVersion: null,
      credentialExpiresAt: null,
    });
    expect(revoked.revokedAt).not.toBeNull();
    expect(await store.accounts.getCredential(c.id)).toBeNull();
    expect(await store.accounts.reconnect(c.id, 'token-5')).toBe(false);
    expect(await store.accounts.refreshCredential(c.id, 'token-5')).toBe(false);
    expect(await store.accounts.markExpired(c.id)).toBe(false);
    expect((await store.accounts.getById(c.id))?.status).toBe('revoked');
    await expect(store.accounts.revoke('missing')).rejects.toThrow(/not found/);
  });
});

describe('shares repository', () => {
  let store: Store;
  let owner: string;
  let target: string;
  let group: string;
  let account: string;

  beforeEach(async () => {
    store = openTestStore().store;
    owner = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'o',
        email: 'o@x',
      })
    ).id;
    target = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 't',
        email: 't@x',
      })
    ).id;
    group = (await store.groups.getOrCreate('devs', 'idp', 'idp')).id;
    account = (
      await store.accounts.create({
        service: 'github',
        owner: { kind: 'user', id: owner },
        displayName: 'gh',
        credential: null,
      })
    ).id;
  });
  afterEach(() => store.close());

  it('stores the account and the target, and makes a share once per target', async () => {
    const input = {
      accountId: account,
      target: { kind: 'user' as const, id: target },
      createdByUserId: owner,
    };
    const first = await store.shares.createUnlessHeld(input);
    expect(first.created).toBe(true);
    expect(first.share).toMatchObject({
      accountId: account,
      target: input.target,
      status: 'active',
    });
    const again = await store.shares.createUnlessHeld(input);
    expect(again).toEqual({ share: first.share, created: false });
    // Another target is another share; a revoked one is made anew.
    const toGroup = await store.shares.createUnlessHeld({
      ...input,
      target: { kind: 'group', id: group },
    });
    expect(toGroup.created).toBe(true);
    await store.shares.revoke({ accountId: account, shareId: first.share.id });
    const remade = await store.shares.createUnlessHeld(input);
    expect(remade.created).toBe(true);
    expect(remade.share.id).not.toBe(first.share.id);
    expect(await store.shares.listForAccount(account)).toHaveLength(3);
  });

  it('lists active shares for a user and their groups, and revokes', async () => {
    const direct = await store.shares.create({
      accountId: account,
      target: { kind: 'user', id: target },
      createdByUserId: owner,
    });
    const viaGroup = await store.shares.create({
      accountId: account,
      target: { kind: 'group', id: group },
      createdByUserId: owner,
    });
    const principals = [
      { kind: 'user' as const, id: target },
      { kind: 'group' as const, id: group },
    ];
    expect((await store.shares.listActiveForTargets(principals)).map((s) => s.id)).toEqual([
      direct.id,
      viaGroup.id,
    ]);
    // Named with another account, the share is not there: nothing is written.
    await expect(
      store.shares.revoke({ accountId: 'another-account', shareId: direct.id }),
    ).rejects.toThrow(NotFoundError);
    expect(await store.shares.get({ accountId: 'another-account', shareId: direct.id })).toBeNull();
    const revoked = await store.shares.revoke({ accountId: account, shareId: direct.id });
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).not.toBeNull();
    expect((await store.shares.listActiveForTargets(principals)).map((s) => s.id)).toEqual([
      viaGroup.id,
    ]);
    expect(await store.shares.listForAccount(account)).toHaveLength(2);
    await expect(store.shares.revoke({ accountId: account, shareId: direct.id })).rejects.toThrow(
      /already revoked/,
    );
    expect(await store.shares.get({ accountId: account, shareId: 'missing' })).toBeNull();
  });
});
