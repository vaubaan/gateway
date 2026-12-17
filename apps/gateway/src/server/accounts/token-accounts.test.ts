/**
 * A service connected with a token pasted by hand — its one way (ADR
 * one-place-to-authorize-services-token-first): what the connect page offers,
 * the check of a pasted token, what is stored, reconnecting an account made
 * a way the plugin no longer offers, and what refresh and revocation do with
 * a token. `mockFetch` only: no service is called.
 */
import { describe, expect, it } from 'vitest';
import type { ApiKeyCredentialSpec, CredentialCheck } from '@vaubaan/plugin-sdk';
import { CredentialRefusal, UpstreamAuthError } from '@vaubaan/shared';

import { serializeSecret } from './credential-codec';
import { ConnectError, type ConnectErrorCode } from './errors';
import { silentLogger } from '../logging';
import {
  accountsHarness,
  fixturePlugin,
  type AccountsHarness,
} from '../../../tests/support/accounts/testing';

const TOKEN = 'pat_secret_0123456789';
const BY_HAND = 'Delete the token on the tokens page.';

const NO_ACCOUNT_SAID = (): Promise<CredentialCheck> =>
  Promise.resolve({ account: null, expiresAt: null });

function tokenSpec(verify = NO_ACCOUNT_SAID): ApiKeyCredentialSpec {
  return {
    kind: 'api-key',
    label: 'personal access token',
    createUrl: 'https://service.example.com/tokens',
    fields: [{ name: 'token', label: 'Personal access token', secret: true }],
    guide: {
      steps: [{ do: 'Create a token.' }],
      reach: { what: 'Things', grant: 'All things', why: 'Each mission narrows it.' },
      permissions: [{ name: 'Things', access: 'read', tools: ['dual__list_things'] }],
      expiry: { kind: 'person-types', recommendedDays: 90 },
      docsUrl: 'https://service.example.com/docs/tokens',
    },
    verify,
  };
}

function dualHarness(verify = NO_ACCOUNT_SAID): AccountsHarness {
  return accountsHarness({
    plugins: [
      fixturePlugin({
        id: 'dual',
        displayName: 'Dual',
        credential: tokenSpec(verify),
        toolTitles: { dual__list_things: 'List things' },
        manualRevocation: BY_HAND,
        discoverResources: async () => [{ service: 'dual', ref: 'space-1', displayName: 'One' }],
      }),
    ],
  });
}

async function expectConnectError(promise: Promise<unknown>, code: ConnectErrorCode) {
  const err = await promise.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ConnectError);
  expect((err as ConnectError).code).toBe(code);
  return err as ConnectError;
}

const IN_A_YEAR = '2027-10-14T00:00:00.000Z';

describe('a service connected with a pasted token', () => {
  it('is offered at once, with the guide the plugin declares', async () => {
    const h = dualHarness();
    const service = await h.service.service('dual');
    expect(service).toMatchObject({
      kind: 'api-key',
      redirects: false,
      label: 'personal access token',
      createUrl: 'https://service.example.com/tokens',
    });
    // By name and access only: the tools stay in the declaration, not on the connect page.
    expect(service?.guide?.permissions).toEqual([
      { name: 'Things', access: 'read', category: null },
    ]);
  });

  it('a pasted token is checked first; who it acts as and its expiry are kept, never the token', async () => {
    const h = dualHarness(async () => ({ account: 'bot-account', expiresAt: IN_A_YEAR }));
    const alice = await h.actor('alice@example.com');
    const done = await h.service.start(alice, 'dual', { fields: { token: TOKEN } });
    if (done.kind !== 'connected') throw new Error('expected an account');
    expect(done.account.credentialExpiresAt).toBe(IN_A_YEAR);
    expect(done.account.metadata).toMatchObject({
      credential_kind: 'api-key',
      account: 'bot-account',
      expires_at: IN_A_YEAR,
    });
    expect(done.discovery).toMatchObject({ ok: true, count: 1 });
    const view = await h.service.get(alice, done.account.id);
    expect(view.credential_kind).toBe('api-key');
    expect(view.token_account).toBe('bot-account');
    expect(view.token_expires_at).toBe(IN_A_YEAR);
    expect(view.service_grant).toEqual({ withdrawnByGateway: false, byHand: BY_HAND });
    expect(JSON.stringify(view)).not.toContain(TOKEN);
  });

  it("keeps the account's top level the check names, cleaned, else the page names the key", async () => {
    const h = dualHarness(async () => ({
      account: 'the Acme team',
      expiresAt: null,
      top: { word: ' Team ', name: '  acme  ' },
    }));
    const alice = await h.actor('alice@example.com');
    const done = await h.service.start(alice, 'dual', { fields: { token: TOKEN } });
    if (done.kind !== 'connected') throw new Error('expected an account');
    expect(done.account.metadata).toMatchObject({ top: { word: 'team', name: 'acme' } });
    const view = await h.service.get(alice, done.account.id);
    expect(view.top).toEqual({ word: 'team', name: 'acme' });
    expect(view.credential_word).toBe('personal access token');

    const odd = dualHarness(async () => ({
      account: 'bot',
      expiresAt: null,
      top: { word: 'Team <b>', name: 'acme' },
    }));
    const bob = await odd.actor('bob@example.com');
    const other = await odd.service.start(bob, 'dual', { fields: { token: TOKEN } });
    if (other.kind !== 'connected') throw new Error('expected an account');
    expect((await odd.service.get(bob, other.account.id)).top).toBeNull();
  });

  it('a token the service rejects, or one already expired, stores nothing', async () => {
    const rejected = dualHarness(async () => {
      throw new UpstreamAuthError('Bad credentials', 401);
    });
    const alice = await rejected.actor('alice@example.com');
    const err = await expectConnectError(
      rejected.service.start(alice, 'dual', { fields: { token: TOKEN } }),
      'credential-rejected',
    );
    // The plugin's sentence names the fix: kept at connect time, with its status.
    expect(err.detail).toBe('Dual: Bad credentials (HTTP 401)');
    expect(await rejected.store.accounts.list()).toHaveLength(0);

    const expired = dualHarness(async () => ({ account: 'x', expiresAt: '2020-01-01T00:00:00Z' }));
    const bob = await expired.actor('bob@example.com');
    const late = await expectConnectError(
      expired.service.start(bob, 'dual', { fields: { token: TOKEN } }),
      'credential-rejected',
    );
    expect(late.detail).toContain('expired on 2020-01-01');
    expect(await expired.store.accounts.list()).toHaveLength(0);
  });

  it("a refusal the plugin wrote reaches the page in the plugin's words, with the credential masked", async () => {
    const sentence = 'the token lacks the scope Things: write; create it again with that scope';
    const refused = dualHarness(async () => {
      throw new CredentialRefusal(sentence, 403);
    });
    const alice = await refused.actor('alice@example.com');
    const err = await expectConnectError(
      refused.service.start(alice, 'dual', { fields: { token: TOKEN } }),
      'credential-rejected',
    );
    expect(err.detail).toBe(`Dual: ${sentence}`);

    const quoted = dualHarness(async () => {
      throw new UpstreamAuthError(`403: {"scopes":[],"token":"${TOKEN}"}`, 403);
    });
    const bob = await quoted.actor('bob@example.com');
    const hidden = await expectConnectError(
      quoted.service.start(bob, 'dual', { fields: { token: TOKEN } }),
      'credential-rejected',
    );
    // A rejection keeps its sentence at connect time, every value of the pasted token masked.
    expect(hidden.detail).toBe('Dual: 403: {"scopes":[],"token":"[credential]"} (HTTP 403)');
    expect(hidden.detail).not.toContain(TOKEN);

    const named = dualHarness(async () => {
      throw new UpstreamAuthError(
        'Dual refused the sign-in of bot: the app password is wrong or was revoked',
        401,
      );
    });
    const carol = await named.actor('carol@example.com');
    const said = await expectConnectError(
      named.service.start(carol, 'dual', { fields: { token: TOKEN } }),
      'credential-rejected',
    );
    expect(said.detail).toBe(
      'Dual: Dual refused the sign-in of bot: the app password is wrong or was revoked (HTTP 401)',
    );
  });

  it('a token the service lists the permissions of: the account names the ones it lacks', async () => {
    const h = dualHarness(async () => ({
      account: 'bot-account',
      expiresAt: IN_A_YEAR,
      granted: ['Other', '  Other  ', 42 as unknown as string],
    }));
    const alice = await h.actor('alice@example.com');
    const done = await h.service.start(alice, 'dual', { fields: { token: TOKEN } });
    if (done.kind !== 'connected') throw new Error('expected an account');
    expect(done.account.metadata).toMatchObject({ granted: ['Other'] });
    const view = await h.service.get(alice, done.account.id);
    expect(view.token_lacks).toEqual([
      { name: 'Things', access: 'read', tools: ['dual__list_things'] },
    ]);

    const holds = dualHarness(async () => ({
      account: null,
      expiresAt: null,
      granted: ['things'],
    }));
    const bob = await holds.actor('bob@example.com');
    const all = await holds.service.start(bob, 'dual', { fields: { token: TOKEN } });
    if (all.kind !== 'connected') throw new Error('expected an account');
    expect((await holds.service.get(bob, all.account.id)).token_lacks).toEqual([]);

    // A service that cannot say leaves it unknown: nothing is guessed.
    const silent = dualHarness(async () => ({ account: null, expiresAt: null }));
    const carol = await silent.actor('carol@example.com');
    const unknown = await silent.service.start(carol, 'dual', { fields: { token: TOKEN } });
    if (unknown.kind !== 'connected') throw new Error('expected an account');
    expect((await silent.service.get(carol, unknown.account.id)).token_lacks).toBeNull();
  });

  it('an account made a way the plugin no longer offers is reconnected with a token, same id', async () => {
    // The OAuth apps of Supabase and Railway, the GitHub App : their accounts carry
    // a kind the plugin no longer declares, and reconnect the way it now offers.
    const h = dualHarness(async () => ({ account: 'bot', expiresAt: null }));
    const alice = await h.actor('alice@example.com');
    const existing = await h.store.accounts.create({
      service: 'dual',
      owner: { kind: 'user', id: alice.user.id },
      displayName: 'Dual',
      credential: serializeSecret({
        kind: 'oauth2',
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: null,
        scopes: [],
        metadata: {},
      }),
      credentialExpiresAt: null,
      metadata: { credential_kind: 'oauth2', installation_id: 'stale-fact' },
    });
    const before = await h.service.get(alice, existing.id);
    expect(before.credential_kind).toBe('oauth2');
    expect(before.token_account).toBeNull();
    // The gateway withdraws nothing for a way it no longer runs: the person does, by hand.
    expect(before.service_grant).toEqual({ withdrawnByGateway: false, byHand: BY_HAND });

    const again = await h.service.start(alice, 'dual', {
      reconnectId: existing.id,
      fields: { token: TOKEN },
    });
    if (again.kind !== 'connected') throw new Error('expected an account');
    expect(again.account.id).toBe(existing.id);
    expect(again.reconnected).toBe(true);
    expect(again.account.metadata).toMatchObject({ credential_kind: 'api-key', account: 'bot' });
    expect(again.account.metadata).not.toHaveProperty('installation_id');
  });

  it('an account made a way the plugin no longer offers discovers nothing and says to reconnect, the plugin never called', async () => {
    // A Gmail account connected by OAuth before Gmail moved to an app password (ADR
    // gmail-over-imap-with-an-app-password): the stored oauth2 secret is not what the
    // plugin reads (`expectCredentialKind` would throw CredentialKindMismatch).
    let discoveries = 0;
    const h = accountsHarness({
      plugins: [
        fixturePlugin({
          id: 'dual',
          displayName: 'Dual',
          credential: tokenSpec(),
          discoverResources: async () => {
            discoveries += 1;
            return [];
          },
        }),
      ],
    });
    const alice = await h.actor('alice@example.com');
    const existing = await h.store.accounts.create({
      service: 'dual',
      owner: { kind: 'user', id: alice.user.id },
      displayName: 'Dual (OAuth)',
      credential: serializeSecret({
        kind: 'oauth2',
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: '2026-01-01T00:00:00.000Z',
        scopes: [],
        metadata: {},
      }),
      credentialExpiresAt: null,
      metadata: { credential_kind: 'oauth2' },
    });
    const view = await h.service.get(alice, existing.id);
    expect(view).toMatchObject({ credential_kind: 'oauth2', way_retired: true });

    const reason =
      'this account was connected a way Dual no longer offers on this gateway (oauth2); its owner reconnects it from Accounts.';
    expect(await h.service.discover(alice, existing.id)).toMatchObject({
      ok: false,
      count: 0,
      error: reason,
    });
    expect(
      await h.service.discoverAfterCall(existing.id, { tool: 'dual__list_things', missionId: 'm' }),
    ).toMatchObject({ record: { ok: false, error: reason }, added: 0 });
    expect(discoveries).toBe(0);
    expect(h.fetch.calls).toHaveLength(0);
    // Nothing is withdrawn at the service for a way the gateway no longer runs.
    expect((await h.service.revoke(alice, existing.id)).serviceGrant).toBe('manual');

    // An account made the plugin's way is not retired.
    const done = await h.service.start(alice, 'dual', { fields: { token: TOKEN } });
    if (done.kind !== 'connected') throw new Error('expected an account');
    expect((await h.service.get(alice, done.account.id)).way_retired).toBe(false);
  });

  it('an account made a way the plugin no longer offers logs it once, then leaves the automatic refresh; its owner still reads why', async () => {
    const warnings: { msg: string; fields: Record<string, unknown> }[] = [];
    const h = accountsHarness({
      plugins: [fixturePlugin({ id: 'dual', displayName: 'Dual', credential: tokenSpec() })],
      logger: {
        ...silentLogger,
        warn: (msg, fields) => warnings.push({ msg, fields: { ...fields } }),
      },
    });
    const alice = await h.actor('alice@example.com');
    const existing = await h.store.accounts.create({
      service: 'dual',
      owner: { kind: 'user', id: alice.user.id },
      displayName: 'Dual (OAuth)',
      credential: serializeSecret({
        kind: 'oauth2',
        accessToken: 'at',
        refreshToken: 'rt',
        expiresAt: null,
        scopes: [],
        metadata: {},
      }),
      credentialExpiresAt: null,
      metadata: { credential_kind: 'oauth2' },
    });
    const reason =
      'this account was connected a way Dual no longer offers on this gateway (oauth2); its owner reconnects it from Accounts.';
    const skipped = {
      msg: 'resource discovery skipped: the account was connected a way its plugin no longer offers',
      fields: { account_id: existing.id, service: 'dual', stored_kind: 'oauth2' },
    };

    // The first automatic refresh records and logs it: a failure the tick counts.
    expect(await h.service.refreshOnItsOwn(existing.id, 'scheduled')).toMatchObject({
      record: { ok: false, error: reason },
    });
    expect(warnings).toEqual([skipped]);
    // The next ones leave it: nothing refreshed, nothing logged.
    expect(await h.service.refreshOnItsOwn(existing.id, 'scheduled')).toBeNull();
    expect(await h.service.refreshOnItsOwn(existing.id, 'on-open')).toBeNull();
    expect(warnings).toHaveLength(1);
    // The owner's Refresh still says why.
    expect(await h.service.discover(alice, existing.id)).toMatchObject({
      ok: false,
      error: reason,
    });
    expect(warnings).toEqual([skipped, skipped]);
  });

  it('an `app-install` account (the GitHub App of earlier builds) is reconnected with a token, its stored blob never read', async () => {
    // The kind the contract no longer knows since the GitHub App was removed: its sealed
    // blob does not decode (`parseSecret` refuses it), and Reconnect must not need it.
    const h = dualHarness(async () => ({ account: 'bot', expiresAt: null }));
    const alice = await h.actor('alice@example.com');
    const existing = await h.store.accounts.create({
      service: 'dual',
      owner: { kind: 'user', id: alice.user.id },
      displayName: 'Dual (app)',
      credential: '{"kind":"app-install","installationId":"1","metadata":{}}',
      credentialExpiresAt: null,
      metadata: { credential_kind: 'app-install', installation_id: '1' },
    });
    expect((await h.service.get(alice, existing.id)).credential_kind).toBe('app-install');

    const again = await h.service.start(alice, 'dual', {
      reconnectId: existing.id,
      fields: { token: TOKEN },
    });
    if (again.kind !== 'connected') throw new Error('expected an account');
    expect(again.account.id).toBe(existing.id);
    expect(again.reconnected).toBe(true);
    expect(again.account.status).toBe('active');
    expect(again.account.metadata).toMatchObject({ credential_kind: 'api-key', account: 'bot' });
    expect(again.account.metadata).not.toHaveProperty('installation_id');
  });

  it('a rejected token cannot be refreshed: the account needs reconnecting', async () => {
    const h = dualHarness();
    const alice = await h.actor('alice@example.com');
    const done = await h.service.start(alice, 'dual', { fields: { token: TOKEN } });
    if (done.kind !== 'connected') throw new Error('expected an account');
    await expect(h.broker.refresh(done.account.id)).rejects.toBeInstanceOf(UpstreamAuthError);
    expect((await h.store.accounts.getById(done.account.id))?.status).toBe('expired');
    expect(h.fetch.calls).toHaveLength(0);
  });

  it('revoking a token account asks the service nothing and says where to delete it', async () => {
    const h = dualHarness();
    const alice = await h.actor('alice@example.com');
    const done = await h.service.start(alice, 'dual', { fields: { token: TOKEN } });
    if (done.kind !== 'connected') throw new Error('expected an account');
    const revoked = await h.service.revoke(alice, done.account.id);
    expect(revoked.serviceGrant).toBe('manual');
    expect(h.fetch.calls).toHaveLength(0);
    expect(h.service.serviceGrantOf(revoked).grant.byHand).toBe(BY_HAND);
  });
});
