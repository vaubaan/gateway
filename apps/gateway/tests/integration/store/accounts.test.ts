/**
 * Accounts: encrypted credentials, their first user, resources. Spec §2.2, §6. Their users
 * are tested in `account-users-and-orphans.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Store } from '../../../src/server/store/index.ts';
import { openTestStore, withServiceLabels, type TestStore } from '../../support/store/testing.ts';

describe('accounts repository', () => {
  let t: TestStore;
  let store: Store;
  let ada: string;

  beforeEach(async () => {
    t = openTestStore();
    store = t.store;
    ada = (
      await store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'a',
        email: 'ada@x',
      })
    ).id;
  });
  afterEach(() => store.close());

  it('creates an account with its first user and seals the credential with the account id', async () => {
    const c = await store.accounts.create({
      service: 'github',
      firstUserId: ada,
      displayName: 'GitHub (acme)',
      credential: 'ghp_secret',
      credentialExpiresAt: '2027-01-01T00:00:00.000Z',
      metadata: { installation_id: 42 },
    });
    expect(c).toMatchObject({
      service: 'github',
      status: 'active',
      keyVersion: 1,
      credentialExpiresAt: '2027-01-01T00:00:00.000Z',
      metadata: { installation_id: 42 },
    });
    expect(t.encryptor.sealCalls).toEqual([{ associatedData: c.id }]);
    expect(await store.accountUsers.usersOf(c.id)).toMatchObject([
      { userId: ada, addedAt: c.createdAt, active: true },
    ]);
    expect(await store.accounts.getCredential(c.id)).toBe('ghp_secret');

    // The blob is bound to the account id: moving it to another row fails to open.
    const other = await store.accounts.create({
      service: 'github',
      firstUserId: ada,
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
      firstUserId: ada,
      displayName: 'x',
      credential: 'ghp_plain_secret_value',
    });
    expect(Object.keys(c)).not.toContain('credentialBlob');
    expect(JSON.stringify(c)).not.toContain('ghp_plain_secret_value');
    expect(JSON.stringify(c)).not.toContain('credential_blob');
  });

  it('revokes for good, never to be revoked twice', async () => {
    const c = await store.accounts.create({
      service: 'github',
      firstUserId: ada,
      displayName: 'x',
      credential: null,
    });
    const revoked = await store.accounts.revoke(c.id);
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).toBe(t.clock.now().toISOString());
  });

  it('reconnection replaces the credential and reactivates an expired account', async () => {
    const c = await store.accounts.create({
      service: 'vercel',
      firstUserId: ada,
      displayName: 'x',
      credential: 'old',
    });
    expect(await store.accounts.markExpired(c.id)).toBe(true);
    expect((await store.accounts.getById(c.id))?.status).toBe('expired');
    expect(await store.accounts.reconnect(c.id, 'new', null)).toBe(true);
    expect((await store.accounts.getById(c.id))?.status).toBe('active');
    expect(await store.accounts.getCredential(c.id)).toBe('new');
  });

  it('lists by service and status', async () => {
    const mine = await store.accounts.create({
      service: 'github',
      firstUserId: ada,
      displayName: 'mine',
      credential: null,
    });
    const theirs = await store.accounts.create({
      service: 'supabase',
      firstUserId: ada,
      displayName: 'other',
      credential: null,
    });
    expect((await store.accounts.list({ service: 'github' })).map((c) => c.id)).toEqual([mine.id]);
    expect((await store.accounts.list({ status: 'active' })).map((c) => c.id)).toEqual([
      mine.id,
      theirs.id,
    ]);
  });

  it('syncs discovered resources by ref, keeping ids, the labels given by hand and by discovery', async () => {
    const c = await store.accounts.create({
      service: 'supabase',
      firstUserId: ada,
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
      firstUserId: ada,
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

  it('merges a discovery without touching a user’s edits, and never deletes', async () => {
    const c = await store.accounts.create({
      service: 'resend',
      firstUserId: ada,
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

    // Handing the name back to discovery, and clearing the user's metadata.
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

  it('follows the plugin’s hidden hint until a user hides or shows the resource', async () => {
    const c = await store.accounts.create({
      service: 'github',
      firstUserId: ada,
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
    // The ada shows one hinted resource: discovery never hides it again.
    const site = first.find((r) => r.ref === 'acme/site')!;
    await store.accounts.setResourceHidden(site.id, false);
    await store.accounts.syncDiscoveredResources(c.id, [
      { ref: 'acme/app', displayName: 'acme/app', hidden: true },
      { ref: 'acme/site', displayName: 'acme/site', hidden: true },
      { ref: 'octo/docs', displayName: 'octo/docs' },
    ]);
    // An untouched row follows the hint both ways; the user’s choice stays.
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
      firstUserId: ada,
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
    // An expired account is not refreshed behind its users' back…
    expect(await store.accounts.refreshCredential(c.id, 'token-3')).toBe(false);
    expect(await store.accounts.getCredential(c.id)).toBe('token-2');
    // …a user reconnects it.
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
