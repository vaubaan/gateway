/**
 * The single mapping from a stored account to the shapes other modules
 * show: its snake_case summary and its active users by email.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openTestStore, type TestStore } from '../../../tests/support/store/testing';
import { accountCredentialKind, accountSummaryOf, activeUserEmailsOf } from './mapping';

describe('accountCredentialKind', () => {
  it('reads the kind as stored, keeps a word the contract no longer knows, and falls back to the plugin', () => {
    expect(accountCredentialKind({ metadata: { credential_kind: 'api-key' } }, 'oauth2')).toBe(
      'api-key',
    );
    // The GitHub App of earlier builds: kept as is, so that the account is refused, not mistaken for a token.
    expect(accountCredentialKind({ metadata: { credential_kind: 'app-install' } }, 'api-key')).toBe(
      'app-install',
    );
    expect(accountCredentialKind({ metadata: {} }, 'api-key')).toBe('api-key');
    expect(accountCredentialKind({ metadata: { credential_kind: '' } }, null)).toBeNull();
  });
});

describe('account mapping', () => {
  let t: TestStore;

  beforeEach(() => {
    t = openTestStore();
  });
  afterEach(() => t.store.close());

  it('summarises a record as id, service, display_name and status, and nothing else', async () => {
    const user = await t.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'a',
      email: 'alice@example.com',
    });
    const record = await t.store.accounts.create({
      service: 'github',
      firstUserId: user.id,
      displayName: 'GitHub (acme)',
      credential: 'secret-value',
      metadata: { installation_id: 42 },
    });
    expect(accountSummaryOf(record)).toEqual({
      id: record.id,
      service: 'github',
      display_name: 'GitHub (acme)',
      status: 'active',
    });
  });

  it('names the active users by email, in the order they were added; a deactivated one is left out', async () => {
    const user = (subject: string, email: string) =>
      t.store.users.upsertFromIdp({ issuer: 'http://idp.test', subject, email });
    const alice = await user('a', 'alice@example.com');
    const bob = await user('b', 'bob@example.com');
    const cy = await user('c', 'cy@example.com');
    const record = await t.store.accounts.create({
      service: 'github',
      firstUserId: alice.id,
      displayName: 'GitHub (acme)',
      credential: null,
    });
    t.clock.advance(1_000);
    await t.store.accountUsers.add(record.id, bob.id);
    t.clock.advance(1_000);
    await t.store.accountUsers.add(record.id, cy.id);
    await t.store.users.markRemoved(cy.id);

    expect(await activeUserEmailsOf(t.store, record.id)).toEqual([
      'alice@example.com',
      'bob@example.com',
    ]);
    await t.store.users.markRemoved(alice.id);
    await t.store.users.markRemoved(bob.id);
    expect(await activeUserEmailsOf(t.store, record.id)).toEqual([]);
  });
});
